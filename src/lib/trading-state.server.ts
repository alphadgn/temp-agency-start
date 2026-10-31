/**
 * The holder's kill switch: running, paused or stopped. Every path that can
 * propose or place reads it at execution time, so a pause lands between two
 * orders of the same run. Neither pause nor stop ever sells, withdraws or
 * transfers anything; stop only cancels open orders this app placed.
 * The trading bar and the floating Kill switch button both call
 * `applyTradingState`: one path, one source of truth.
 */

import { stateChangeDetail, TradingHaltedError, type BeforeSend, type StateChangeSource, type TradingState } from "@/domain/kill-switch";
import { overallStopLine, reportHasErrors, STOP_VENUE_LABEL, venueRecordLine, type VenueStopReport } from "@/domain/venue-stop";
import type { TrackedProposal } from "@/lib/venue-stop.server";

export type { TradingState } from "@/domain/kill-switch";

export interface TradingControl {
  readonly state: TradingState;
  readonly changedAtIso: string;
  readonly automatic: boolean;
  readonly automaticNotices: boolean;
}

function stateOf(v: unknown): TradingState {
  return v === "paused" || v === "stopped" ? v : "running";
}

export async function readTradingControl(userId: string): Promise<TradingControl> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("profiles")
    .select("trading_state,trading_state_changed_at,automatic,automatic_notices")
    .eq("id", userId)
    .maybeSingle();
  return {
    // No profile row reads as paused: nothing trades on an unreadable switch.
    state: data ? stateOf(data.trading_state) : "paused",
    changedAtIso: data?.trading_state_changed_at ?? new Date(0).toISOString(),
    automatic: data?.automatic === true,
    automaticNotices: data?.automatic_notices !== false,
  };
}

export async function isRunning(userId: string): Promise<boolean> {
  return (await readTradingControl(userId)).state === "running";
}

/**
 * The last-moment gate. Every venue send function calls this immediately
 * before the order request leaves, so a Stop that lands after the earlier
 * checks (and after Kraken's validate=true pre-check) still sends nothing.
 */
export function switchGate(userId: string): BeforeSend {
  return async () => {
    const { state } = await readTradingControl(userId);
    if (state !== "running") throw new TradingHaltedError(state);
  };
}

type ProposalLite = {
  id: string;
  user_id: string;
  temp_id: number;
  question: string;
  condition_id: string | null;
  outcome: string;
  limit_cents: number;
  size: number;
  model_cents: number | null;
  venue_cents: number | null;
  edge_points: number | null;
  strategy_id: string | null;
  rule_index: number | null;
  venue: string | null;
  mode?: string | null;
  order_id: string | null;
  venue_order_id: string | null;
  userref: number | null;
};

async function recordEvent(p: ProposalLite, type: "expired" | "cancelled" | "failed", detail: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { proposalEvent, ledgerRow } = await import("@/lib/proposals.server");
  await supabaseAdmin.from("employment_events").insert(
    ledgerRow({
      userId: p.user_id,
      event: proposalEvent({
        type,
        at: Date.now(),
        tempId: p.temp_id,
        proposalId: p.id,
        market: p.question,
        conditionId: p.condition_id,
        outcome: p.venue === "kraken" || p.venue === "robinhood" ? null : p.outcome === "no" ? "no" : "yes",
        limitCents: p.limit_cents,
        shares: p.size,
        modelCents: p.model_cents,
        venueCents: p.venue_cents,
        edgePoints: p.edge_points,
        edgeFloorPoints: null,
        strategyId: p.strategy_id,
        ruleIndex: p.rule_index,
        detail,
      }),
    }),
  );
}

/** One `trading_state` row on the holder's record, under their lowest hired TEMP (the record is per TEMP). */
async function recordStateChange(userId: string, state: TradingState, via: StateChangeSource, detail: string, counts: { expired: number; cancelled: number; cancelFailures: readonly string[] }, venues: readonly VenueStopReport[] = []) {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: hired } = await supabaseAdmin.from("employment_events").select("temp_id").eq("user_id", userId).eq("type", "hired").order("temp_id").limit(1);
    const tempId = hired?.[0]?.temp_id;
    if (typeof tempId !== "number") return;
    const at = Date.now();
    const venueResults = venues.map(({ cancelledIds: _ids, ...v }) => v);
    const payload = { id: `trading-state-${state}-${at}`, at, tempId, type: "trading_state" as const, state, via, ...counts, venues: venueResults, detail };
    await supabaseAdmin.from("employment_events").insert({ user_id: userId, temp_id: tempId, at: new Date(at).toISOString(), type: "trading_state", payload: payload as never });
  } catch (e) {
    // The switch has already landed; a record write failure never undoes it.
    console.error("[trading-state:record]", e instanceof Error ? e.message : e);
  }
}

export interface StateChangeResult {
  readonly control: TradingControl;
  /** Per-venue cancel results (Stop only). */
  readonly venues: readonly VenueStopReport[];
  readonly expired: number;
  readonly cancelled: number;
  readonly cancelFailures: readonly string[];
}

export async function applyTradingState(userId: string, state: TradingState, via: StateChangeSource = "trading_bar"): Promise<StateChangeResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const nowIso = new Date().toISOString();
  // The switch is written first: every desk and confirmCore re-read it before
  // each order, so a run already in progress stops before its next order.
  const { error } = await supabaseAdmin
    .from("profiles")
    .update({ trading_state: state, trading_state_changed_at: nowIso })
    .eq("id", userId);
  if (error) throw new Error(error.message);

  let expired = 0;
  let cancelled = 0;
  const cancelFailures: string[] = [];

  if (state !== "running") {
    // Waiting proposals die with the pause: nothing approves into a stopped desk.
    const { data: pending } = await supabaseAdmin
      .from("proposals")
      .update({ state: "expired", decided_at: nowIso, decided_via: "app", error: `trading ${state} by the holder` })
      .eq("user_id", userId)
      .eq("state", "pending")
      .select("*");
    for (const p of (pending ?? []) as ProposalLite[]) {
      expired += 1;
      await recordEvent(p, "expired", `expired because the holder ${state === "paused" ? "paused" : "stopped"} trading`);
    }
  }

  let venues: VenueStopReport[] = [];
  if (state === "stopped") {
    // The switch is already written above, so every desk loop and confirmCore
    // refuse a new order from here on. Now cancel at each venue in parallel.
    const { loadAppOrders, krakenAdapter, kalshiAdapter, robinhoodAdapter, polymarketAdapter, openRunLog, runAllVenueStops } = await import("@/lib/venue-stop.server");
    const app = await loadAppOrders(userId);
    const log = await openRunLog(userId, via);
    const poly = polymarketAdapter(userId, app);
    const adapters = [krakenAdapter(userId, app), kalshiAdapter(userId, app), robinhoodAdapter(userId, app), ...(poly ? [poly] : [])];
    venues = await runAllVenueStops(adapters, log.update);
    await log.close(overallStopLine(venues, `${new Date().toISOString().slice(11, 19)} UTC`));

    // Mark the proposals whose orders the venue confirmed cancelled.
    const byOrder = new Map<string, TrackedProposal>();
    for (const p of app.proposals) {
      if (p.state !== "placed" && p.state !== "resting") continue;
      if (p.venue_order_id) byOrder.set(p.venue_order_id, p);
      if (p.order_id) byOrder.set(p.order_id, p);
    }
    for (const v of venues) {
      cancelled += v.cancelled;
      for (const f of v.failed) cancelFailures.push(`${STOP_VENUE_LABEL[v.venue]} ${f.orderId}: ${f.error}`);
      for (const id of v.cancelledIds) {
        const tracked = byOrder.get(id);
        if (!tracked) continue;
        const { data: full } = await supabaseAdmin.from("proposals").update({ state: "cancelled", error: null }).eq("id", tracked.id).select("*");
        const row = (full ?? [])[0] as ProposalLite | undefined;
        if (row) await recordEvent(row, "cancelled", `order ${id} cancelled at ${STOP_VENUE_LABEL[v.venue]} because the holder stopped trading`);
      }
    }
  }

  const counts = { expired, cancelled, cancelFailures };
  const detail = [stateChangeDetail({ state, via, expired, cancelled, cancelFailures: venues.length > 0 ? [] : cancelFailures }), ...venues.map(venueRecordLine)].join(" ");
  await recordStateChange(userId, state, via, detail, counts, venues);
  if (state === "stopped") {
    const { notify } = await import("@/lib/notify.server");
    await notify(userId, {
      event: { kind: "trading_stopped" },
      title: via === "kill_switch" ? "Kill switch: trading stopped" : "Trading stopped",
      body: detail,
      link: "/dashboard",
      dedupeKey: `trading-stopped:${nowIso}`,
    });
    for (const v of venues.filter(reportHasErrors)) {
      await notify(userId, {
        event: { kind: "trading_stopped" },
        title: `Kill switch: cancel failed at ${STOP_VENUE_LABEL[v.venue]}`,
        body: venueRecordLine(v),
        link: "/dashboard",
        dedupeKey: `kill-cancel-failed:${v.venue}:${nowIso}`,
      });
    }
  }

  return { control: await readTradingControl(userId), venues, expired, cancelled, cancelFailures };
}

export interface KillSwitchStatus {
  /** Whether a key is stored per venue (no venue call is made to read this). */
  readonly connections: { readonly kraken: boolean; readonly kalshi: boolean; readonly robinhood: boolean };
  readonly lastRun: {
    readonly startedAtIso: string;
    readonly finishedAtIso: string | null;
    /** "verification" = a read-only check that listed open orders without changing the trading state. */
    readonly via: string | null;
    readonly venues: readonly Omit<VenueStopReport, "cancelledIds">[];
  } | null;
}

export async function readKillSwitchStatus(userId: string): Promise<KillSwitchStatus> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const [k, ka, rh, run] = await Promise.all([
    supabaseAdmin.from("kraken_credentials").select("api_key").eq("user_id", userId).maybeSingle(),
    supabaseAdmin.from("kalshi_credentials").select("user_id").eq("user_id", userId).maybeSingle(),
    supabaseAdmin.from("robinhood_credentials").select("user_id").eq("user_id", userId).maybeSingle(),
    supabaseAdmin.from("kill_switch_runs").select("started_at,finished_at,venues,via").eq("user_id", userId).order("started_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const r = run.data as { started_at: string; finished_at: string | null; venues: Record<string, VenueStopReport> | null; via: string | null } | null;
  return {
    connections: { kraken: !!(k.data as { api_key: string | null } | null)?.api_key, kalshi: !!ka.data, robinhood: !!rh.data },
    lastRun: r
      ? {
          startedAtIso: r.started_at,
          finishedAtIso: r.finished_at,
          via: r.via ?? null,
          venues: Object.values(r.venues ?? {}).map(({ cancelledIds: _ids, ...v }) => v),
        }
      : null,
  };
}
