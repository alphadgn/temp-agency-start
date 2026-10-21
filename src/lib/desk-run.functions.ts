import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { EmploymentEvent, Desk } from "@/domain/events";
import { foldRoster } from "@/domain/roster";
import { foldCareer } from "@/domain/career";
import { foldFinancial } from "@/domain/financial";
import { rankReaches } from "@/domain/desks";
import { contextFor, edgeFloorFor, intentFrom, tradableAssessment } from "@/domain/desk";
import { adjudicate, parseIntent } from "@/domain/supervisor";
import { effectiveEdgeFloor, matchRule, strategyRuleSchema, type MarketFacts, type StrategyMode, type StrategyRule } from "@/domain/strategy";
import {
  bucketLabel,
  capBreach,
  concentrationBreach,
  sizeShares,
  startOfUtcDay,
} from "@/domain/desk-run";
import type { Assessment } from "@/domain/pricing";
import type { PriceableMarket } from "@/domain/board";

/**
 * The desk run. A holder presses a button; nothing here is on a schedule.
 * Automatic running against real money is a later decision and is not made
 * here.
 *
 * Every market that clears the effective floor is turned into a typed intent
 * and passed through the same `parseIntent` and `adjudicate` the rest of the
 * app uses. A refusal, a stand-aside and a suppressed duplicate are all
 * written to the record; none of them is a silent skip.
 */

export interface DeskRunOutcome {
  readonly proposed: number;
  readonly refused: number;
  readonly stoodAside: number;
  readonly suppressed: number;
  readonly capRefused: number;
  readonly tooSmall: number;
  readonly concentrationSkipped: number;
  readonly bookSizeSource: string;
  readonly notes: readonly string[];
}

function factsFor(m: PriceableMarket): MarketFacts {
  const q = m.question;
  return {
    symbol: q.symbol,
    direction:
      q.kind === "terminal"
        ? q.direction
        : q.kind === "barrier"
          ? q.towards === "up"
            ? "above"
            : "below"
          : null,
    daysToExpiry: m.assessment.tYears * 365,
    liquidityUsd: m.liquidityUsd,
    volume24hUsd: m.volume24hUsd,
    spreadCents: m.book.spreadCents,
    depthUsd: m.book.depthUsd,
  };
}

const SIX_HOURS = 6 * 60 * 60 * 1000;

function rulesOf(params: unknown): StrategyRule[] {
  const rows = (params as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(rows)) return [];
  const out: StrategyRule[] = [];
  for (const row of rows) {
    const parsed = strategyRuleSchema.safeParse(row);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

function highestDesk(rank: Parameters<typeof rankReaches>[0]): Desk {
  if (rankReaches(rank, "floor")) return "floor";
  if (rankReaches(rank, "copilot")) return "copilot";
  if (rankReaches(rank, "research_ii")) return "research_ii";
  return "research";
}
function originOf(): string {
  return (
    getRequestHeader("origin") ??
    (getRequestHeader("host") ? `https://${getRequestHeader("host")}` : "")
  );
}

async function settingsFor(
  supabase: { from: (t: string) => any },
  userId: string,
): Promise<{
  enabled: boolean;
  intervalMinutes: number;
  mode: "live";
  venue: "polymarket" | "kraken" | "robinhood" | "both";
  lastRunAt: string | null;
}> {
  const { data } = await supabase
    .from("automation_settings")
    .select("enabled,interval_minutes,mode,venue,last_run_at")
    .eq("user_id", userId)
    .maybeSingle();
  return {
    enabled: data?.enabled === true,
    intervalMinutes: data?.interval_minutes ?? 15,
    mode: "live" as const,
    venue: data?.venue === "polymarket" || data?.venue === "kraken" || data?.venue === "robinhood" ? data.venue : "both",
    lastRunAt: data?.last_run_at ?? null,
  };
}

export const runDesk = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ mode: z.literal("live").default("live") }).parse(data ?? {}),
  )
  .handler(async ({ data, context }): Promise<DeskRunOutcome> => {
    const { runDeskFor } = await import("@/lib/desk-run.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const settings = await settingsFor(supabaseAdmin, context.userId);
    return runDeskFor({
      supabase: supabaseAdmin,
      userId: context.userId,
      mode: data.mode,
      now: Date.now(),
      origin: originOf(),
      venue: settings.venue,
    });
  });

export interface DueRunResult {
  readonly ran: boolean;
  readonly reason: string;
  readonly proposed: number;
}

/**
 * The run the app makes on the holder's behalf while they have it open. It is
 * the same run the schedule makes, with the same interval and the same claim
 * on `last_run_at`, so having the app open never doubles the work. It can
 * propose and it can never place an order.
 */
export const runDeskIfDue = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<DueRunResult> => {
    const { userId } = context;
    const { supabaseAdmin: supabase } = await import("@/integrations/supabase/client.server");
    // Training never waits on the schedule: hired Interns keep training while
    // the app is open, whatever the desk is doing.
    try {
      const { trainHolder, liveBoard } = await import("@/lib/training.server");
      await trainHolder({ supabase, userId, now: Date.now(), board: liveBoard(Date.now()) });
    } catch (e) {
      console.error("[training]", e instanceof Error ? e.message : e);
    }

    const settings = await settingsFor(supabase, userId);
    if (!settings.enabled) return { ran: false, reason: "the schedule is off", proposed: 0 };

    const now = Date.now();
    const last = settings.lastRunAt ? Date.parse(settings.lastRunAt) : 0;
    if (now - last < settings.intervalMinutes * 60_000) {
      return { ran: false, reason: "the next run is not due yet", proposed: 0 };
    }

    // Claim the slot before doing any work, exactly as the schedule does: two
    // open tabs must not both run the same desk.
    const claimedAt = new Date(now).toISOString();
    const claim = supabase
      .from("automation_settings")
      .update({ last_run_at: claimedAt })
      .eq("user_id", userId);
    const { data: claimed } = await (settings.lastRunAt === null
      ? claim.is("last_run_at", null)
      : claim.eq("last_run_at", settings.lastRunAt)
    ).select("user_id");
    if (!claimed || claimed.length === 0) {
      return { ran: false, reason: "another run already claimed this slot", proposed: 0 };
    }

    const { runDeskFor } = await import("@/lib/desk-run.server");
    const outcome = await runDeskFor({
      supabase,
      userId,
      mode: settings.mode,
      now: Date.now(),
      origin: originOf(),
      venue: settings.venue,
    });
    return { ran: true, reason: "the desk worked", proposed: outcome.proposed };
  });

export interface ProposalRow {
  readonly id: string;
  readonly tempId: number;
  readonly question: string;
  readonly outcome: string;
  readonly venue: string;
  readonly pair: string | null;
  readonly volume: number | null;
  readonly limitCents: number;
  readonly shares: number;
  readonly maxLossCents: number;
  readonly modelCents: number | null;
  readonly venueCents: number | null;
  readonly edgePoints: number | null;
  readonly state: string;
  readonly createdAt: string;
  readonly decidedAt: string | null;
  readonly tokenExpiresAt: string | null;
  readonly decidedVia: string | null;
  readonly orderId: string | null;
  readonly ruleNumber: number | null;
  readonly error: string | null;
  readonly mode: StrategyMode;
  readonly filledShares: number;
  readonly avgFillCents: number | null;
}

export const listProposals = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ProposalRow[]> => {
    const { data, error } = await context.supabase
      .from("proposals")
      .select(
        "id,temp_id,question,outcome,venue,pair,size,limit_cents,max_loss_cents,model_cents,venue_cents,edge_points,state,created_at,decided_at,token_expires_at,decided_via,error,order_id,rule_index,mode,filled_size,avg_fill_cents",
      )
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({
      id: r.id,
      tempId: r.temp_id,
      question: r.question,
      outcome: r.outcome,
      venue: r.venue,
      pair: r.pair,
      volume: r.venue === "kraken" ? r.size : null,
      limitCents: r.limit_cents,
      shares: r.size,
      maxLossCents: r.max_loss_cents,
      modelCents: r.model_cents,
      venueCents: r.venue_cents,
      edgePoints: r.edge_points,
      state: r.state,
      createdAt: r.created_at,
      decidedAt: r.decided_at,
      tokenExpiresAt: r.token_expires_at,
      decidedVia: r.decided_via,
      orderId: r.order_id,
      ruleNumber: r.rule_index === null ? null : r.rule_index + 1,
      error: r.error,
      mode: "live" as const,
      filledShares: r.filled_size ?? 0,
      avgFillCents: r.avg_fill_cents,
    }));
  });


/* ------------------------------------------------------- Kraken spot board */

export interface SpotBoardRow {
  readonly pairId: string;
  readonly fairValue: number;
  readonly costPrice: number;
  readonly edgePoints: number;
  readonly zScore: number | null;
  readonly rationale: string;
}

export interface SpotBoardView {
  readonly readAt: number;
  readonly priceable: readonly SpotBoardRow[];
  readonly unpriceable: readonly { pairId: string; reason: string }[];
}

/**
 * The Kraken side of the board, read live. Public market data only: it needs
 * no credentials, because reading a price is not trading.
 */
export const listSpotBoard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<SpotBoardView> => {
    const { buildSpotBoard, pairForAsset } = await import("@/lib/kraken-board.server");
    const now = Date.now();
    try {
      const board = await buildSpotBoard(
        ["BTC", "ETH", "SOL"].map((asset) => pairForAsset(asset)),
        now,
      );
      return {
        readAt: board.readAt,
        priceable: board.priceable.map((m) => ({
          pairId: m.pairId,
          fairValue: m.assessment.fairValue,
          costPrice: m.assessment.costPrice,
          edgePoints: m.assessment.edgePoints,
          zScore: m.assessment.zScore,
          rationale: m.assessment.rationale,
        })),
        unpriceable: board.unpriceable.map((u) => ({ pairId: u.pairId, reason: u.reason })),
      };
    } catch {
      return {
        readAt: now,
        priceable: [],
        unpriceable: [{ pairId: "kraken", reason: "Kraken could not be read just now, so no spot price is shown" }],
      };
    }
  });

/**
 * Start work immediately. It is what the Hire button calls: the schedule
 * would otherwise wait out its interval and the holder would be told their
 * TEMPs are working while nothing had yet been read. It claims the slot the
 * same way, so it cannot double up with the schedule.
 */
export const runDeskNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<DueRunResult> => {
    const { userId } = context;
    const { supabaseAdmin: supabase } = await import("@/integrations/supabase/client.server");
    // Training never waits on the schedule: hired Interns keep training while
    // the app is open, whatever the desk is doing.
    try {
      const { trainHolder, liveBoard } = await import("@/lib/training.server");
      await trainHolder({ supabase, userId, now: Date.now(), board: liveBoard(Date.now()) });
    } catch (e) {
      console.error("[training]", e instanceof Error ? e.message : e);
    }

    const settings = await settingsFor(supabase, userId);
    if (!settings.enabled) return { ran: false, reason: "the schedule is off", proposed: 0 };

    const claimedAt = new Date().toISOString();
    const claim = supabase
      .from("automation_settings")
      .update({ last_run_at: claimedAt })
      .eq("user_id", userId);
    const { data: claimed } = await (settings.lastRunAt === null
      ? claim.is("last_run_at", null)
      : claim.eq("last_run_at", settings.lastRunAt)
    ).select("user_id");
    if (!claimed || claimed.length === 0) {
      return { ran: false, reason: "a run is already under way", proposed: 0 };
    }

    const { runDeskFor } = await import("@/lib/desk-run.server");
    const outcome = await runDeskFor({
      supabase,
      userId,
      mode: settings.mode,
      now: Date.now(),
      origin: originOf(),
      venue: settings.venue,
    });
    return { ran: true, reason: "the desk worked", proposed: outcome.proposed };
  });

export interface WorkerStatus {
  readonly tempId: number;
  readonly desk: string;
  readonly venue: string;
  readonly state: "working" | "waiting" | "idle";
  readonly detail: string;
  readonly lastRunIso: string | null;
  /** The saved Agency Settings in effect for this TEMP right now. */
  readonly role: string;
  readonly trades: boolean;
  readonly authority: "countersign" | "autonomous";
  /** Why it did not trade on its last run, when the plan stopped it. */
  readonly planBlock: string | null;
  /** A promotion it earned that waits for the holder's countersign. */
  readonly pendingPromotion: { readonly from: string; readonly to: string } | null;
  /** The latest run's rule checks: which parameter passed or blocked, against its limit. */
  readonly checklist: { readonly at: string; readonly lines: readonly string[] } | null;
}

export interface DeskStatus {
  readonly enabled: boolean;
  readonly intervalMinutes: number;
  readonly venue: string;
  readonly lastRunIso: string | null;
  readonly nextRunIso: string | null;
  readonly armedStrategy: string | null;
  readonly pending: number;
  readonly workers: readonly WorkerStatus[];
  readonly activity: readonly { at: string; line: string }[];
}

/** What each TEMP is doing right now, and what the last runs actually did. */
export const readDeskStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<DeskStatus> => {
    const { supabase, userId } = context;
    const settings = await settingsFor(supabase, userId);

    const [{ data: posts }, { data: armed }, { data: pendingRows }, { data: log }] =
      await Promise.all([
        supabase
          .from("assignments")
          .select("temp_id,job,venue")
          .eq("user_id", userId)
          .eq("active", true),
        supabase
          .from("strategies")
          .select("name")
          .eq("user_id", userId)
          .eq("armed", true)
          .limit(1),
        supabase
          .from("proposals")
          .select("id,temp_id")
          .eq("user_id", userId)
          .eq("state", "pending"),
        supabase
          .from("employment_events")
          .select("at,temp_id,type,payload")
          .eq("user_id", userId)
          .order("at", { ascending: false })
          .limit(40),
      ]);

    const armedName = armed?.[0]?.name ?? null;
    const waiting = new Set((pendingRows ?? []).map((p) => p.temp_id as number));

    const { loadRosterPlan } = await import("@/lib/agency-plan.server");
    const { effectiveRole, withAuthority, ROLE_TITLE } = await import("@/domain/plan");
    const { pendingPromotion } = await import("@/domain/promotion-sign");
    const { data: profile } = await supabase.from("profiles").select("automatic").eq("id", userId).maybeSingle();
    const plan = withAuthority(await loadRosterPlan(userId), profile?.automatic === true);
    const { fetchAllPages } = await import("@/lib/paged");
    const careerRows = await fetchAllPages((from, to) =>
      supabase
        .from("employment_events")
        .select("payload")
        .eq("user_id", userId)
        .in("type", ["promotion_earned", "promotion_granted"])
        .order("at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    );
    const careerEvents = careerRows.map((r) => r.payload as never);
    const planBlockByTemp = new Map<number, string>();
    for (const row of log ?? []) {
      const tempId = row.temp_id as number;
      if (row.type !== "desk_run" || planBlockByTemp.has(tempId)) continue;
      const pl = (row.payload as { plan?: { action?: string }; note?: string } | null);
      const action = pl?.plan?.action;
      planBlockByTemp.set(tempId, action && action !== "trade" ? String(pl?.note ?? action) : "");
    }

    const { data: runRows } = await supabase
      .from("employment_events")
      .select("at,temp_id,payload")
      .eq("user_id", userId)
      .eq("type", "desk_run")
      .order("at", { ascending: false })
      .limit(30);
    const checklistByTemp = new Map<number, { at: string; lines: string[] }>();
    for (const row of runRows ?? []) {
      const tempId = row.temp_id as number;
      const lines = (row.payload as { checklist?: unknown } | null)?.checklist;
      if (checklistByTemp.has(tempId) || !Array.isArray(lines)) continue;
      checklistByTemp.set(tempId, { at: row.at as string, lines: lines.map(String) });
    }

    const lastRunByTemp = new Map<number, string>();
    for (const row of log ?? []) {
      const tempId = row.temp_id as number;
      if ((row.type === "desk_run" || row.type === "proposed") && !lastRunByTemp.has(tempId)) {
        lastRunByTemp.set(tempId, row.at as string);
      }
    }

    const workers: WorkerStatus[] = (posts ?? []).map((p) => {
      const tempId = p.temp_id as number;
      const state: WorkerStatus["state"] = waiting.has(tempId)
        ? "waiting"
        : settings.enabled && armedName !== null
          ? "working"
          : "idle";
      const detail = waiting.has(tempId)
        ? "a trade is on your desk for a decision"
        : !settings.enabled
          ? "the schedule is off, so nothing is being read"
          : armedName === null
            ? "no strategy is armed, so there is nothing to work to"
            : `reading its markets every ${settings.intervalMinutes} minutes`;
      return {
        tempId,
        desk: p.job as string,
        venue: p.venue as string,
        state,
        detail,
        lastRunIso: lastRunByTemp.get(tempId) ?? null,
        role: ROLE_TITLE[effectiveRole(plan, tempId).role],
        trades: effectiveRole(plan, tempId).trades,
        authority: plan.tradeAuthority,
        planBlock: planBlockByTemp.get(tempId) || null,
        checklist: checklistByTemp.get(tempId) ?? null,
        pendingPromotion: (() => {
          const p = pendingPromotion(tempId, careerEvents);
          return p ? { from: p.from, to: p.to } : null;
        })(),
      };
    });

    const activity = (log ?? [])
      .map((row) => {
        const payload = row.payload as { note?: unknown; type?: unknown } | null;
        const note = typeof payload?.note === "string" ? payload.note : String(row.type);
        return { at: row.at as string, line: `#${String(row.temp_id).padStart(4, "0")} ${row.type}: ${note}` };
      })
      .slice(0, 25);

    const nextRunIso =
      settings.enabled && settings.lastRunAt
        ? new Date(Date.parse(settings.lastRunAt) + settings.intervalMinutes * 60_000).toISOString()
        : null;

    return {
      enabled: settings.enabled,
      intervalMinutes: settings.intervalMinutes,
      venue: settings.venue,
      lastRunIso: settings.lastRunAt,
      nextRunIso,
      armedStrategy: armedName,
      pending: pendingRows?.length ?? 0,
      workers,
      activity,
    };
  });

/** The holder countersigns an earned promotion. The unchanged promotion gate is re-checked first. */
export const countersignPromotion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ tempId: z.number().int().min(1).max(2222) }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; detail: string }> => {
    const { userId } = context;
    const { supabaseAdmin: supabase } = await import("@/integrations/supabase/client.server");
    const { fetchAllPages } = await import("@/lib/paged");
    const rows = await fetchAllPages((from, to) =>
      supabase
        .from("employment_events")
        .select("payload")
        .eq("user_id", userId)
        .eq("temp_id", data.tempId)
        .order("at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    );
    const events = rows.map((r) => r.payload as unknown as EmploymentEvent);
    const { pendingPromotion, grantFromEarned } = await import("@/domain/promotion-sign");
    const { foldCareer, evaluatePromotion } = await import("@/domain/career");
    const earned = pendingPromotion(data.tempId, events);
    if (!earned) return { ok: false, detail: "No promotion is waiting for this TEMP." };
    const verdict = evaluatePromotion(foldCareer(data.tempId, events));
    if (!verdict.promotable || verdict.nextRank !== earned.to) {
      return { ok: false, detail: "The record no longer meets the promotion gate, so nothing changed." };
    }
    const now = Date.now();
    const grant = grantFromEarned(earned, now, `ev-${now.toString(36)}-${crypto.randomUUID().slice(0, 8)}`);
    const { movePromoted } = await import("@/lib/training.server");
    const moved = await movePromoted(supabase, userId, [data.tempId], now);
    const { error: insErr } = await supabase.from("employment_events").insert(
      [grant, ...moved].map((e) => ({
        user_id: userId,
        temp_id: e.tempId,
        at: new Date(e.at).toISOString(),
        type: e.type,
        payload: e as unknown as never,
      })),
    );
    if (insErr) throw new Error(insErr.message);
    return { ok: true, detail: `Promotion countersigned: ${earned.from} to ${earned.to}.` };
  });
