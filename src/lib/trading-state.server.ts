/**
 * The holder's kill switch: running, paused or stopped. Every path that can
 * propose or place reads it at execution time, so a pause lands between two
 * orders of the same run. Neither pause nor stop ever sells, withdraws or
 * transfers anything; stop only cancels open orders this app placed.
 * The trading bar and the floating Kill switch button both call
 * `applyTradingState`: one path, one source of truth.
 */

import { cancelRouteOf, stateChangeDetail, type StateChangeSource, type TradingState } from "@/domain/kill-switch";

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
async function recordStateChange(userId: string, state: TradingState, via: StateChangeSource, detail: string, counts: { expired: number; cancelled: number; cancelFailures: readonly string[] }) {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: hired } = await supabaseAdmin.from("employment_events").select("temp_id").eq("user_id", userId).eq("type", "hired").order("temp_id").limit(1);
    const tempId = hired?.[0]?.temp_id;
    if (typeof tempId !== "number") return;
    const at = Date.now();
    const payload = { id: `trading-state-${state}-${at}`, at, tempId, type: "trading_state" as const, state, via, ...counts, detail };
    await supabaseAdmin.from("employment_events").insert({ user_id: userId, temp_id: tempId, at: new Date(at).toISOString(), type: "trading_state", payload: payload as never });
  } catch (e) {
    // The switch has already landed; a record write failure never undoes it.
    console.error("[trading-state:record]", e instanceof Error ? e.message : e);
  }
}

export interface StateChangeResult {
  readonly control: TradingControl;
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

  if (state === "stopped") {
    const { data: open } = await supabaseAdmin
      .from("proposals")
      .select("*")
      .eq("user_id", userId)
      .in("state", ["placed", "resting"]);
    const rows = (open ?? []) as ProposalLite[];

    const kraken = rows.filter((r) => cancelRouteOf(r) === "kraken");
    const robinhood = rows.filter((r) => cancelRouteOf(r) === "robinhood");
    const poly = rows.filter((r) => cancelRouteOf(r) === "polymarket");
    for (const r of rows.filter((x) => cancelRouteOf(x) === "unsupported")) {
      cancelFailures.push(`${r.question}: this app has no order path at ${r.venue}, so nothing was cancelled there`);
    }

    if (kraken.length > 0) {
      const { loadKraken } = await import("@/lib/kraken-credentials.server");
      const { cancelOwnOrder } = await import("@/lib/kraken.server");
      const account = await loadKraken(userId);
      for (const p of kraken) {
        const txid = p.venue_order_id ?? p.order_id;
        if (!account?.key || !txid) {
          cancelFailures.push(`${p.question}: no Kraken key or order id to cancel with`);
          continue;
        }
        const res = await cancelOwnOrder(txid, p.userref, account.key);
        if (res.ok) {
          cancelled += 1;
          await supabaseAdmin.from("proposals").update({ state: "cancelled", error: null }).eq("id", p.id);
          await recordEvent(p, "cancelled", `order ${txid} cancelled at Kraken because the holder stopped trading`);
        } else {
          cancelFailures.push(`${p.question}: ${res.detail}`);
        }
      }
    }

    if (robinhood.length > 0) {
      const { loadRobinhood } = await import("@/lib/robinhood-credentials.server");
      const { cancelOrder } = await import("@/lib/robinhood-api.server");
      let account: Awaited<ReturnType<typeof loadRobinhood>> = null;
      try {
        account = await loadRobinhood(userId);
      } catch {
        account = null;
      }
      for (const p of robinhood) {
        const orderId = p.venue_order_id ?? p.order_id;
        if (!account?.key || !orderId) {
          cancelFailures.push(`${p.question}: no Robinhood key or order id to cancel with`);
          continue;
        }
        try {
          await cancelOrder(account.key, orderId);
          cancelled += 1;
          await supabaseAdmin.from("proposals").update({ state: "cancelled", error: null }).eq("id", p.id);
          await recordEvent(p, "cancelled", `order ${orderId} cancelled at Robinhood because the holder stopped trading`);
        } catch (e) {
          cancelFailures.push(`${p.question}: ${e instanceof Error ? e.message : "Robinhood did not confirm the cancel"}`);
        }
      }
    }

    if (poly.length > 0) {
      const { loadCredentials } = await import("@/lib/credentials.server");
      const { cancelOrder } = await import("@/lib/clob.server");
      let stored: Awaited<ReturnType<typeof loadCredentials>> = null;
      try {
        stored = await loadCredentials(userId);
      } catch {
        stored = null;
      }
      for (const p of poly) {
        if (!stored || !p.order_id) {
          cancelFailures.push(`${p.question}: no prediction market key or order id to cancel with`);
          continue;
        }
        const res = await cancelOrder({ creds: stored.creds, address: stored.address, orderId: p.order_id });
        if (res.ok) {
          cancelled += 1;
          await supabaseAdmin.from("proposals").update({ state: "cancelled", error: null }).eq("id", p.id);
          await recordEvent(p, "cancelled", `order ${p.order_id} cancelled at the prediction market because the holder stopped trading`);
        } else {
          cancelFailures.push(`${p.question}: ${res.detail}`);
        }
      }
    }
  }

  const counts = { expired, cancelled, cancelFailures };
  const detail = stateChangeDetail({ state, via, ...counts });
  await recordStateChange(userId, state, via, detail, counts);
  if (state === "stopped") {
    const { notify } = await import("@/lib/notify.server");
    await notify(userId, {
      event: { kind: "trading_stopped" },
      title: via === "kill_switch" ? "Kill switch: trading stopped" : "Trading stopped",
      body: detail,
      link: "/dashboard",
      dedupeKey: `trading-stopped:${nowIso}`,
    });
  }

  return { control: await readTradingControl(userId), expired, cancelled, cancelFailures };
}
