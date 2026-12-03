import { nextAgentName } from "@/domain/strategy-names";
import type { Database, Json as DbJson } from "@/integrations/supabase/types";
// Required jsonb columns refuse null, so every stored value here is typed non-null.
type Json = NonNullable<DbJson>;
import { atrPctSeries, configKey, monthBook, pickOnTrain, runSweep, sweepGrid, type SweepBars, type SweepCandidate, type SweepConfig } from "@/domain/exit-sweep";
import { minimumOrderUsd } from "@/domain/exit-guard";
import { hedgeDefaults } from "@/domain/hedge-point";
import { EVENT_SERIES, hourlySigma, nearStrikes } from "@/domain/kalshi-event-edge";
import { kalshiSample, kalshiScore, kalshiTopOfBook, type KalshiServingModel } from "@/domain/kalshi-model";
import { monteCarlo } from "@/domain/probability";
import { readPullbackParams } from "@/domain/pullback";
import { entryLogicOf, rsiBuyBelowOf, spotEdgeFloorPoints, spotEntryOf, spotIndicatorsOf, type StrategyRule } from "@/domain/strategy";
import { reentryCandidates, pullbackCandidates } from "@/domain/exit-config-backtest";
import { DEFAULT_TAKER_RATE } from "@/domain/fees";
import { entryQualityBlock, strategyFamilyOf, trend4hFromBars } from "@/domain/entry-quality";
import { assetOf } from "@/domain/rule-check";
import { paperVariantById, paperVariantExit } from "@/domain/paper-tournament";
import {
  INITIAL_RESERVE_USD, INITIAL_SLOTS, SPOT_STAKE_USD, agentMayTrade, AGENT_FAMILY, KALSHI_MAX_STAKE_USD, CHALLENGER_BUDGET_USD,
  candidateStats, challengerFunding, freeCashUsd, gateStatus, hasStopAndTrail, kalshiNet, kalshiQuarterKelly,
  limitFillBar, resolveSpotPlan, retirementCheck, spotNet, stepSpotBar, walkBook,
  type ClosedTrade, type MinuteBar, type SpotPlan, type SpotPosState, type TournamentStrategy,
} from "@/domain/paper-tournament";
import { flowToCandles, spotSignals, type SpotSignal, type SpotSignalConfig } from "@/domain/paper-signals";
import {
  TOURNAMENT_PAIRS, assetOfPair, kalshiFeeMultiplier, kalshiOpenMarkets, kalshiOrderbook, kalshiResult, krakenDepth,
  krakenNameOf, krakenPairRules, paperFees, readCandles, readFlowBars, type Book, type Db, type PairRules, type PaperFees,
} from "@/lib/paper-market.server";

/**
 * PAPER TOURNAMENT engine. The founder's $10,000 paper account, split across
 * candidate setups with their own sub-budgets. Every fill is simulated from
 * real public market data: Kraken limits only when real trades go through
 * the price, taker fills by walking Kraken's real book at the holder's real
 * fee tier, Kalshi buys at the real best ask within its depth with the real
 * fee. Its own ledger (paper_tournament_*), never the employment record.
 *
 * GUARD: never imports a venue order API, a credential loader or a signing
 * module, and never reads the trading state: the holder's Pause/Stop and the
 * live kill switch stop live trading only (founder, 2026-11-01). Guarded by
 * src/lib/__tests__/paper-tournament-guard.test.ts.
 */

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const KALSHI_EVERY_MS = 10 * MIN;
const RETUNE_EVERY_MS = 7 * DAY;
const SIGNAL_MAX_AGE_MS = 15 * MIN;
const REENTRY_ID = "affa77c3-53de-4894-9fca-6e06de39460e";
const PAPER_COPY_ID = "de11ebf0-f2e3-4dc8-a7dc-7b10489bc293";
const PULLBACK_ID = "5496ec01-b64b-4ba3-8435-0b1f17da2c2f";
const SWEEP_PREFIX = "founder-sweep-2026-10-31-";
const KALSHI_MODEL_SCOPE = "kalshi-serving-2026-11-01";

export interface SpotConfig {
  readonly type: "spot";
  readonly signal: SpotSignalConfig;
  readonly exit: SweepConfig;
  readonly sweep?: { readonly scope: string; readonly oosNetUsd: number | null; readonly oosTrades: number | null; readonly profitFactor: number | null } | null;
  /** Playbook entry conditions (playbook candidates only). */
  readonly conditions?: unknown;
  /**
   * Paper-only stop/target variant id from PAPER_STOP_TARGET_VARIANTS.
   * Absent keeps the candidate's own exit. Live stops never read this.
   */
  readonly paperVariantId?: string | null;
}
export interface KalshiConfig {
  readonly type: "kalshi";
  readonly modelId: string;
  /** Added to the trained threshold: challengers are stricter variants. */
  readonly thresholdBump: number;
  readonly nearPct: number;
  readonly perEvent: number;
  readonly conditions?: unknown;
}
export type CandidateConfig = SpotConfig | KalshiConfig;

type CandRow = Database["public"]["Tables"]["paper_tournament_candidates"]["Row"];
type TradeRow = Database["public"]["Tables"]["paper_tournament_trades"]["Row"];
type AcctRow = Database["public"]["Tables"]["paper_accounts"]["Row"];

const r2 = (v: number) => Math.round(v * 100) / 100;
const iso = (t: number) => new Date(t).toISOString();
const ms = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);
const num = (v: unknown) => (v === null || v === undefined ? NaN : Number(v));

async function log(db: Db, userId: string, kind: string, detail: string, candidateId: string | null = null, data: Record<string, unknown> = {}) {
  const { error } = await db.from("paper_tournament_log").insert({ user_id: userId, kind, detail, candidate_id: candidateId, data: data as Json });
  if (error) console.error("[tournament log]", error.message);
}

/* ------------------------------------------------------------ candidates */

interface SweepRow { scope: string; key: string; strategy: string; tf: number; cfg: SweepConfig; net: number | null; trades: number | null; pf: number | null }

/** Swept configurations for one strategy, best out-of-sample net first, only those with a stop AND a trailing stop. */
export async function rankedSweep(db: Db, strategy: "reentry" | "pullback" | "hedge"): Promise<SweepRow[]> {
  const out: SweepRow[] = [];
  for (let page = 0; page < 10; page++) {
    const { data, error } = await db
      .from("backtests")
      .select("scope, key:result->>key, strategy:result->>strategy, tf:result->timeframeMinutes, cfg:result->config, net:result->out_of_sample->netPnlUsd, trades:result->out_of_sample->trades, pf:result->out_of_sample->profitFactor")
      .eq("kind", "strategy_compare")
      .like("scope", `${SWEEP_PREFIX}${strategy === "hedge" ? "hedge" : strategy}-%`)
      .range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as unknown as { scope: string; key: string; strategy: string; tf: unknown; cfg: SweepConfig; net: unknown; trades: unknown; pf: unknown }[]) {
      if (!r.cfg || !hasStopAndTrail(r.cfg)) continue;
      const net = r.net === null ? null : Number(r.net);
      out.push({ scope: r.scope, key: r.key, strategy: r.strategy, tf: Number(r.tf), cfg: r.cfg, net, trades: r.trades === null ? null : Number(r.trades), pf: r.pf === null ? null : Number(r.pf) });
    }
    if (!data || data.length < 1000) break;
  }
  return out.sort((a, b) => (b.net ?? -1e9) - (a.net ?? -1e9) || a.scope.localeCompare(b.scope));
}

/** The minutes a maker limit rests: the sweep counted 1-minute bars. */
const toMinuteExit = (cfg: SweepConfig, barMinutes = 1): SweepConfig => ({ ...cfg, cancelBars: cfg.cancelBars * barMinutes });

async function strategyRule(db: Db, id: string): Promise<StrategyRule> {
  const { data, error } = await db.from("strategies").select("params").eq("id", id).maybeSingle();
  if (error || !data) throw new Error(`strategy ${id} not readable`);
  return ((data.params as { rules: StrategyRule[] }).rules)[0]!;
}

function reentrySignal(rule: StrategyRule, tf: number): SpotSignalConfig {
  const ind = spotIndicatorsOf(rule);
  return { kind: "reentry", tf, floorPoints: spotEdgeFloorPoints(rule), meanBars: ind.meanBars, rsiPeriod: ind.rsiPeriod, rsiBuyBelow: rsiBuyBelowOf(rule), spotEntry: spotEntryOf(rule), logic: entryLogicOf(rule) };
}

async function pullbackSignal(db: Db, tf: number): Promise<SpotSignalConfig> {
  const { data } = await db.from("strategies").select("params").eq("id", PULLBACK_ID).maybeSingle();
  const params = readPullbackParams((data?.params as { pullback?: unknown } | undefined)?.pullback);
  // The sweep also replayed Pullback on 4h and daily bars; the checklist reads the bar length from here.
  return { kind: "pullback", tf, params: { ...params, timeframe_minutes: tf } as unknown as typeof params };
}

function signalFor(strategy: "reentry" | "pullback" | "hedge", tf: number, re: StrategyRule, pb: SpotSignalConfig): SpotSignalConfig {
  if (strategy === "reentry") return reentrySignal(re, tf);
  if (strategy === "pullback") return { ...(pb as Extract<SpotSignalConfig, { kind: "pullback" }>), tf, params: { ...(pb as Extract<SpotSignalConfig, { kind: "pullback" }>).params, timeframe_minutes: tf } as unknown as Extract<SpotSignalConfig, { kind: "pullback" }>["params"] };
  return { kind: "hedge", tf: 1, params: hedgeDefaults("flow", "kraken") };
}

const spotCfgFromSweep = (row: SweepRow, signal: SpotSignalConfig): SpotConfig => ({
  type: "spot",
  signal,
  exit: toMinuteExit(row.cfg),
  sweep: { scope: row.scope, oosNetUsd: row.net, oosTrades: row.trades, profitFactor: row.pf },
});

/**
 * Create (or confirm) the holder's $10,000 paper account and the founder's
 * starting split. Idempotent: an existing account is left as it is.
 */
export async function startPaperTournament(db: Db, userId: string, now = Date.now()): Promise<{ started: boolean; candidates: number }> {
  const { data: existing } = await db.from("paper_accounts").select("user_id").eq("user_id", userId).maybeSingle();
  if (existing) return { started: false, candidates: 0 };

  const [re, copyRule, pb, ranked, model] = await Promise.all([
    strategyRule(db, REENTRY_ID),
    strategyRule(db, PAPER_COPY_ID),
    pullbackSignal(db, 5),
    Promise.all((["reentry", "pullback", "hedge"] as const).map(async (s) => [s, await rankedSweep(db, s)] as const)).then((x) => new Map(x)),
    db.from("backtests").select("id").eq("kind", "entry_model").eq("scope", KALSHI_MODEL_SCOPE).maybeSingle(),
  ]);
  if (!model.data) throw new Error("the Kalshi serving model is not stored; run scripts/kalshi-serving-model.ts");

  const rows: Database["public"]["Tables"]["paper_tournament_candidates"]["Insert"][] = [];
  for (const s of INITIAL_SLOTS) {
    let config: CandidateConfig, key: string, ref: string | null, stake = SPOT_STAKE_USD;
    if (s.source.kind === "sweep") {
      const row = ranked.get(s.source.strategy)!.filter((r) => s.source.kind === "sweep" && (s.source.strategy !== "reentry" || r.tf === 1440))[s.source.rank - 1];
      if (!row) throw new Error(`no sweep row for ${s.slot}`);
      config = spotCfgFromSweep(row, signalFor(s.source.strategy, row.tf, re, pb));
      key = `tf${row.tf}-${row.key}`;
      ref = row.scope;
    } else if (s.source.kind === "paper_copy") {
      const exit: SweepConfig = { order: "maker_entry_tp", cancelBars: 3, stop: { kind: "pct", pct: 2 }, trail: { kind: "atr_after_1r", mult: 3 }, tpPct: null };
      const tf = spotIndicatorsOf(copyRule).intervalMinutes;
      config = { type: "spot", signal: reentrySignal(copyRule, tf), exit, sweep: null };
      key = `paper-copy-tf${tf}-${configKey(exit)}`;
      ref = PAPER_COPY_ID;
    } else {
      config = { type: "kalshi", modelId: model.data.id, thresholdBump: 0, nearPct: 3, perEvent: 8 };
      key = "kalshi-model-thr+0";
      ref = KALSHI_MODEL_SCOPE;
      stake = KALSHI_MAX_STAKE_USD;
    }
    rows.push({ user_id: userId, slot: s.slot, name: s.name, strategy: s.strategy, venue: s.venue, category: s.category, origin: "initial", config: config as unknown as Json, config_key: key, source_ref: ref, initial_budget_usd: s.budgetUsd, budget_usd: s.budgetUsd, stake_usd: stake, started_at: iso(now) });
  }

  const { error: aErr } = await db.from("paper_accounts").insert({ user_id: userId, starting_usd: 10_000, reserve_usd: INITIAL_RESERVE_USD, started_at: iso(now), last_retune_at: iso(now) });
  if (aErr) throw new Error(aErr.message);
  const { data: made, error } = await db.from("paper_tournament_candidates").insert(rows).select("id,name,budget_usd");
  if (error) throw new Error(error.message);
  await log(db, userId, "started", `Paper tournament started on a $10,000 paper account (separate from live funds). Reserve $${INITIAL_RESERVE_USD.toFixed(2)}.`);
  for (const c of made ?? []) await log(db, userId, "allocated", `${c.name}: $${Number(c.budget_usd).toFixed(2)}`, c.id);
  return { started: true, candidates: made?.length ?? 0 };
}

/* ------------------------------------------------------------ the tick */

interface Market {
  readonly now: number;
  readonly fees: PaperFees;
  rules(): Promise<Map<string, PairRules>>;
  book(pair: string): Promise<Book | null>;
  flow(pair: string, fromMs: number): Promise<MinuteBar[]>;
  candles(pair: string, interval: number, bars: number): Promise<import("@/domain/indicators").Candle[]>;
}

function marketFor(db: Db, fees: PaperFees, now: number): Market {
  const memo = new Map<string, Promise<unknown>>();
  const once = <T>(k: string, f: () => Promise<T>): Promise<T> => {
    if (!memo.has(k)) memo.set(k, f());
    return memo.get(k) as Promise<T>;
  };
  const flowFull = (pair: string, fromMs: number) => once(`flow:${pair}:${fromMs}`, () => readFlowBars(db, pair, fromMs, Math.floor(now / MIN) * MIN));
  return {
    now,
    fees,
    rules: () => once("rules", krakenPairRules),
    book: (pair) => once(`book:${pair}`, () => krakenDepth(krakenNameOf(pair) ?? pair)),
    flow: (pair, fromMs) => flowFull(pair, Math.floor(fromMs / MIN) * MIN),
    candles: (pair, interval, bars) => once(`c:${pair}:${interval}:${bars}`, () => readCandles(db, pair, interval, now - (bars + 2) * interval * MIN)),
  };
}

/** Run one tick for every paper account. Overlapping ticks skip an account another tick holds. */
export async function tickAllTournaments(db: Db, now = Date.now()): Promise<{ accounts: number; results: unknown[] }> {
  const { data: accts } = await db.from("paper_accounts").select("*");
  const results: unknown[] = [];
  for (const a of accts ?? []) {
    const lease = iso(now + 4 * MIN);
    const { data: claimed } = await db
      .from("paper_accounts")
      .update({ tick_lease_until: lease })
      .eq("user_id", a.user_id)
      .or(`tick_lease_until.is.null,tick_lease_until.lt.${iso(now)}`)
      .select("*");
    if (!claimed || claimed.length === 0) { results.push({ userId: a.user_id, skipped: "another tick holds this account" }); continue; }
    try {
      results.push({ userId: a.user_id, ...(await tickAccount(db, claimed[0]!, now)) });
    } catch (e) {
      console.error("[tournament]", e instanceof Error ? e.message : e);
      results.push({ userId: a.user_id, error: e instanceof Error ? e.message : "tick failed" });
    } finally {
      await db.from("paper_accounts").update({ tick_lease_until: null, last_tick_at: iso(now) }).eq("user_id", a.user_id);
    }
  }
  return { accounts: accts?.length ?? 0, results };
}

/** The holder's prediction-market betting opt-in (profiles.prediction_markets_on). Unreadable = off: fails closed. */
export async function predictionMarketsOn(db: Db, userId: string): Promise<boolean> {
  const { data, error } = await db.from("profiles").select("prediction_markets_on").eq("id", userId).maybeSingle();
  if (error || !data) return false;
  return data.prediction_markets_on === true;
}

interface Ctx {
  readonly db: Db;
  readonly userId: string;
  readonly m: Market;
  readonly notes: string[];
  readonly fills: string[];
}

export async function tickAccount(db: Db, acct: AcctRow, now: number) {
  const fees = await paperFees(db, acct.user_id);
  const ctx: Ctx = { db, userId: acct.user_id, m: marketFor(db, fees, now), notes: [], fills: [] };
  const { data: cands } = await db.from("paper_tournament_candidates").select("*").eq("user_id", acct.user_id);
  const all = (cands ?? []) as CandRow[];
  const { data: live } = await db.from("paper_tournament_trades").select("*").eq("user_id", acct.user_id).in("status", ["pending", "open"]);
  const open = (live ?? []) as TradeRow[];

  // A. Pending limits and open positions (exits never stop, retired or not).
  for (const t of open) {
    try {
      const c = all.find((x) => x.id === t.candidate_id);
      if (!c) continue;
      if (t.venue === "kraken") await manageSpot(ctx, c, t);
      else await manageKalshi(ctx, t);
    } catch (e) {
      ctx.notes.push(`trade ${t.id.slice(0, 8)}: ${e instanceof Error ? e.message : e}`);
    }
  }

  // B. New entries for running, non-Playbook research agents (Playbook entries are matched on desk runs).
  // Prediction-market agents trade (even on paper) only after the holder opts in to prediction-market betting.
  const predictionOn = await predictionMarketsOn(db, acct.user_id);
  const kalshiDue = !acct.last_kalshi_at || now - ms(acct.last_kalshi_at) >= KALSHI_EVERY_MS;
  for (const c of all.filter((x) => x.status === "running" && x.origin !== "playbook" && agentMayTrade(x.category, predictionOn))) {
    try {
      const cfg = c.config as unknown as CandidateConfig;
      if (cfg.type === "spot") await enterSpot(ctx, c, cfg);
      else if (kalshiDue) await enterKalshi(ctx, c, cfg, null);
    } catch (e) {
      ctx.notes.push(`${c.name}: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (kalshiDue) await db.from("paper_accounts").update({ last_kalshi_at: iso(now) }).eq("user_id", acct.user_id);

  // C. Retire losers and replace them; return cash of retired candidates once their trades are closed.
  await retireAndReplace(ctx, acct);

  // D. Playbook promotion (full gate) and the daily Playbook re-check.
  await promoteWinners(ctx);
  if (!acct.last_recheck_at || now - ms(acct.last_recheck_at) >= DAY) {
    try {
      const { dailyPlaybookRecheck } = await import("@/lib/playbook.server");
      await dailyPlaybookRecheck(db, acct.user_id, now);
      await db.from("paper_accounts").update({ last_recheck_at: iso(now) }).eq("user_id", acct.user_id);
    } catch (e) {
      ctx.notes.push(`playbook re-check: ${e instanceof Error ? e.message : e}`);
    }
  }

  // E. Weekly walk-forward retune on hourly prices (Re-entry, Pullback).
  if (acct.last_retune_at && now - ms(acct.last_retune_at) >= RETUNE_EVERY_MS) {
    try {
      await weeklyRetune(ctx);
    } catch (e) {
      ctx.notes.push(`retune: ${e instanceof Error ? e.message : e}`);
    }
    await db.from("paper_accounts").update({ last_retune_at: iso(now) }).eq("user_id", acct.user_id);
  }
  return { fills: ctx.fills, notes: ctx.notes };
}

/* --------------------------------------------------------- spot handling */

interface StoredPlan extends SpotPlan { readonly atrPct: number | null; readonly state?: SpotPosState }

function lastClosedMinute(now: number): number {
  return Math.floor(now / MIN) * MIN - MIN;
}

async function committedUsd(db: Db, candidateId: string): Promise<{ committed: number; realised: number; closed: ClosedTrade[] }> {
  const { data } = await db.from("paper_tournament_trades").select("status,cost_usd,entry_fee_usd,net_usd,opened_at,closed_at,limit_price,qty").eq("candidate_id", candidateId);
  let committed = 0, realised = 0;
  const closed: ClosedTrade[] = [];
  for (const t of data ?? []) {
    if (t.status === "pending") committed += num(t.cost_usd) || 0;
    else if (t.status === "open") committed += (num(t.cost_usd) || 0) + (num(t.entry_fee_usd) || 0);
    else if (t.status === "closed") {
      realised += num(t.net_usd) || 0;
      closed.push({ openedAt: ms(t.opened_at), closedAt: ms(t.closed_at), netUsd: num(t.net_usd) || 0 });
    }
  }
  return { committed, realised, closed };
}

async function exitBySell(ctx: Ctx, t: TradeRow, level: number | null, reason: string, atMs: number): Promise<boolean> {
  const book = await ctx.m.book(t.instrument);
  const qty = num(t.qty);
  if (!book || book.bids.length === 0) { ctx.notes.push(`${t.instrument}: no Kraken book, exit waits`); return false; }
  const w = walkBook(book.bids, { qty });
  const lastLevel = book.bids[Math.max(0, w.levels - 1)]?.price ?? null;
  // Beyond the visible book, the rest is priced at the last visible level (worse never better).
  const avg = w.complete ? w.avgPrice! : (w.notional + (qty - w.qty) * (lastLevel ?? 0)) / qty;
  const price = level === null ? avg : Math.min(level, avg);
  const kn = krakenNameOf(t.instrument) ?? "";
  await closeSpot(ctx, t, price, ctx.m.fees.taker(kn), reason, atMs, { kind: "taker_book_walk", bookReadAt: book.readAt, levelsWalked: w.levels, visibleComplete: w.complete, bookAvg: avg, cappedAt: level, feeRate: ctx.m.fees.taker(kn), feeSource: ctx.m.fees.source });
  return true;
}

async function closeSpot(ctx: Ctx, t: TradeRow, exit: number, feeRate: number, reason: string, atMs: number, fill: Record<string, unknown>) {
  const n = spotNet({ qty: num(t.qty), entry: num(t.entry_price), exit, entryFeeUsd: num(t.entry_fee_usd), exitFeeRate: feeRate });
  const { error } = await ctx.db.from("paper_tournament_trades").update({
    status: "closed", exit_price: exit, exit_fee_usd: n.exitFeeUsd, net_usd: n.netUsd, exit_reason: reason, closed_at: iso(atMs), exit_fill: fill as Json, updated_at: iso(ctx.m.now),
  }).eq("id", t.id).eq("status", "open");
  if (error) throw new Error(error.message);
  ctx.fills.push(`SELL ${t.instrument} ${reason} at ${exit.toFixed(4)} net $${n.netUsd.toFixed(2)}`);
  const cand = await ctx.db.from("paper_tournament_candidates").select("state").eq("id", t.candidate_id).maybeSingle();
  const st = (cand.data?.state ?? {}) as Record<string, Record<string, number>>;
  await ctx.db.from("paper_tournament_candidates").update({ state: { ...st, lastClosedAt: { ...(st["lastClosedAt"] ?? {}), [t.instrument]: atMs } } as Json }).eq("id", t.candidate_id);
}

async function manageSpot(ctx: Ctx, c: CandRow, t: TradeRow) {
  const cfg = c.config as unknown as SpotConfig;
  const through = lastClosedMinute(ctx.m.now);
  const plan0 = t.plan as unknown as StoredPlan;
  if (t.status === "pending") {
    if (c.status !== "running") {
      await ctx.db.from("paper_tournament_trades").update({ status: "missed", exit_reason: "research agent retired before the limit filled", updated_at: iso(ctx.m.now) }).eq("id", t.id).eq("status", "pending");
      return;
    }
    const placed = ms(t.placed_at), cancelAt = ms(t.cancel_at);
    // Only whole minutes after the limit was placed count: trades before it could not have filled it.
    const firstBar = Math.ceil(placed / MIN) * MIN;
    const bars = (await ctx.m.flow(t.instrument, firstBar)).filter((b) => b.t >= firstBar && b.t < cancelAt && b.t <= through);
    const rules = (await ctx.m.rules()).get(krakenNameOf(t.instrument) ?? "");
    const tick = rules?.tick ?? plan0.tick;
    const limit = num(t.limit_price);
    const fill = limitFillBar(limit, tick, bars);
    if (!fill) {
      if (through + MIN >= cancelAt) {
        await ctx.db.from("paper_tournament_trades").update({ status: "missed", exit_reason: "limit not traded through before cancel", checked_through: iso(through), updated_at: iso(ctx.m.now) }).eq("id", t.id).eq("status", "pending");
        ctx.fills.push(`MISSED ${t.instrument} limit ${limit}`);
      } else {
        await ctx.db.from("paper_tournament_trades").update({ checked_through: iso(through) }).eq("id", t.id);
      }
      return;
    }
    const stake = num(t.cost_usd);
    const qty = stake / limit;
    const kn = krakenNameOf(t.instrument) ?? "";
    const plan = resolveSpotPlan(cfg.exit, limit, plan0.atrPct, tick);
    if (!plan) throw new Error("exit plan could not be built");
    const opened: TradeRow = { ...t, status: "open", entry_price: limit, qty, entry_fee_usd: stake * ctx.m.fees.maker(kn), opened_at: iso(fill.t + MIN) };
    const { error } = await ctx.db.from("paper_tournament_trades").update({
      status: "open", entry_price: limit, qty, entry_fee_usd: opened.entry_fee_usd, opened_at: opened.opened_at, stop_price: plan.fixedStop, high_water: limit,
      plan: { ...plan, atrPct: plan0.atrPct, state: { high: limit, fillBarT: fill.t, stopLimit: null } } as unknown as Json,
      entry_fill: { kind: "maker_limit_traded_through", bar: iso(fill.t), barLow: fill.l, limit, tick, feeRate: ctx.m.fees.maker(kn), feeSource: ctx.m.fees.source } as Json,
      checked_through: iso(fill.t - MIN), updated_at: iso(ctx.m.now),
    }).eq("id", t.id).eq("status", "pending");
    if (error) throw new Error(error.message);
    ctx.fills.push(`BUY ${t.instrument} maker limit ${limit} filled (${c.name})`);
    const { data: fresh } = await ctx.db.from("paper_tournament_trades").select("*").eq("id", t.id).maybeSingle();
    if (fresh) await manageSpot(ctx, c, fresh as TradeRow);
    return;
  }
  // Open position: completed minute bars since the last check.
  const from = ms(t.checked_through) + MIN;
  const bars = (await ctx.m.flow(t.instrument, from)).filter((b) => b.t >= from && b.t <= through);
  if (bars.length === 0) return;
  let state: SpotPosState = plan0.state ?? { high: num(t.entry_price), fillBarT: null, stopLimit: null };
  let lastT = from - MIN;
  for (const b of bars) {
    const r = stepSpotBar(plan0, state, b);
    state = r.state;
    lastT = b.t;
    const a = r.action;
    if (a.kind === "none") continue;
    const kn = krakenNameOf(t.instrument) ?? "";
    if (a.kind === "maker") {
      await closeSpot(ctx, t, a.price, ctx.m.fees.maker(kn), a.reason, b.t + MIN, { kind: "maker_limit_traded_through", bar: iso(b.t), barHigh: b.h, price: a.price, feeRate: ctx.m.fees.maker(kn), feeSource: ctx.m.fees.source });
      return;
    }
    const done = await exitBySell(ctx, t, a.kind === "taker" ? a.level : null, a.kind === "fallback" ? `${a.reason} (maker stop not filled, left at market)` : a.reason, ctx.m.now);
    if (done) return;
    break;
  }
  await ctx.db.from("paper_tournament_trades").update({ plan: { ...plan0, state } as unknown as Json, high_water: state.high, checked_through: iso(lastT), updated_at: iso(ctx.m.now) }).eq("id", t.id).eq("status", "open");
}

/** Signals for one spot candidate on each pair, from closed bars only. */
export async function candidateSignals(m: Market, cfg: SpotConfig, afterT: Record<string, number>, pairs: readonly string[] = TOURNAMENT_PAIRS.map((p) => p.pair)): Promise<SpotSignal[]> {
  const out: SpotSignal[] = [];
  for (const pair of pairs) {
    const s = cfg.signal;
    let sig: SpotSignal[] = [];
    if (s.kind === "hedge") {
      const flow = (await m.flow(pair, m.now - 6 * HOUR)) as unknown as import("@/domain/order-flow").FlowBar[];
      sig = spotSignals(s, pair, { signal: flowToCandles(flow), flow }, afterT[pair] ?? 0, m.now);
    } else if (s.kind === "pullback") {
      const [intra, daily] = await Promise.all([m.candles(pair, s.tf, 260), m.candles(pair, 1440, 720)]);
      sig = spotSignals(s, pair, { signal: intra.slice(-260), daily }, afterT[pair] ?? 0, m.now);
    } else {
      const bars = await m.candles(pair, s.tf, Math.max(80, s.meanBars + 40));
      sig = spotSignals(s, pair, { signal: bars }, afterT[pair] ?? 0, m.now);
    }
    out.push(...sig);
  }
  return out;
}

/** Open (taker) or rest (maker) one paper spot entry for a candidate. Returns the trade id, or a reason. */
export async function openSpotEntry(ctx: Ctx, c: CandRow, cfg: SpotConfig, s: SpotSignal, playbookEntryId: string | null): Promise<{ id: string | null; reason: string | null }> {
  const stake = num(c.stake_usd);
  const family = strategyFamilyOf(String(c.strategy ?? ""));
  const [{ data: openRows }, { data: candRows }] = await Promise.all([
    ctx.db.from("paper_tournament_trades").select("candidate_id,instrument,side,cost_usd,status").eq("user_id", ctx.userId).in("status", ["pending", "open"]),
    ctx.db.from("paper_tournament_candidates").select("id,strategy").eq("user_id", ctx.userId),
  ]);
  const familyByCandidate = new Map((candRows ?? []).map((row) => [row.id, strategyFamilyOf(String(row.strategy ?? ""))]));
  let trend4h: ReturnType<typeof trend4hFromBars> | null = null;
  try {
    const bars = await ctx.m.candles(s.pair, 240, 80);
    trend4h = trend4hFromBars(bars.map((bar) => ({ h: bar.h, l: bar.l, c: bar.c, v: bar.v })));
  } catch {
    trend4h = null;
  }
  const money = await committedUsd(ctx.db, c.id);
  const free = freeCashUsd(num(c.budget_usd), money.realised, money.committed);
  const blocked = entryQualityBlock({
    holderId: ctx.userId,
    family,
    asset: assetOf(s.pair),
    direction: "long",
    longOnly: family !== "short",
    trend4h,
    held: (openRows ?? []).map((row) => ({
      holderId: ctx.userId,
      family: familyByCandidate.get(row.candidate_id) ?? family,
      asset: assetOf(row.instrument),
      direction: row.side === "short" ? "short" as const : "long" as const,
      exposureUsd: num(row.cost_usd),
    })),
    stakeUsd: stake,
    maxSymbolExposureUsd: null,
    availableCashUsd: free,
  });
  if (blocked) return { id: null, reason: blocked };
  const exitCfg = paperVariantById(cfg.paperVariantId);
  const exit = exitCfg ? paperVariantExit(cfg.exit, exitCfg) : cfg.exit;
  const kn = krakenNameOf(s.pair) ?? "";
  if (free < stake * (1 + ctx.m.fees.taker(kn))) return { id: null, reason: `free cash $${free.toFixed(2)} is below the $${stake.toFixed(2)} stake plus the taker fee` };
  const rules = (await ctx.m.rules()).get(kn);
  if (!rules) return { id: null, reason: "Kraken pair rules unreadable" };
  const min = minimumOrderUsd({ orderMin: rules.orderMin, costMin: rules.costMin, price: s.limit, usdRate: 1, feeRate: ctx.m.fees.taker(kn) });
  if (min === null || stake < min) return { id: null, reason: `stake below Kraken's minimum ($${min?.toFixed(2) ?? "unknown"})` };
  const now = ctx.m.now;
  const base = { user_id: ctx.userId, candidate_id: c.id, playbook_entry_id: playbookEntryId, venue: "kraken", instrument: s.pair, side: "long", signal_at: iso(s.t), placed_at: iso(now), features: s.features as Json, checked_through: iso(lastClosedMinute(now)) };
  if (exit.order === "taker") {
    const book = await ctx.m.book(s.pair);
    if (!book || book.asks.length === 0) return { id: null, reason: "no Kraken book" };
    const w = walkBook(book.asks, { usd: stake });
    if (!w.complete || !w.avgPrice) return { id: null, reason: "visible book too thin for the stake" };
    const plan = resolveSpotPlan(exit, w.avgPrice, s.atrPct, rules.tick);
    if (!plan) return { id: null, reason: "no ATR yet for the stop" };
    const fee = w.notional * ctx.m.fees.taker(kn);
    const { data, error } = await ctx.db.from("paper_tournament_trades").insert({
      ...base, status: "open", opened_at: iso(now), entry_price: w.avgPrice, qty: w.qty, cost_usd: w.notional, entry_fee_usd: fee, stop_price: plan.fixedStop, high_water: w.avgPrice,
      plan: { ...plan, atrPct: s.atrPct, state: { high: w.avgPrice, fillBarT: null, stopLimit: null } } as unknown as Json,
      entry_fill: { kind: "taker_book_walk", bookReadAt: book.readAt, levelsWalked: w.levels, avgPrice: w.avgPrice, bestAsk: book.asks[0]!.price, feeRate: ctx.m.fees.taker(kn), feeSource: ctx.m.fees.source } as Json,
    }).select("id").single();
    if (error) return { id: null, reason: error.message };
    ctx.fills.push(`BUY ${s.pair} taker $${w.notional.toFixed(2)} at ${w.avgPrice.toFixed(4)} (${c.name})`);
    return { id: data.id, reason: null };
  }
  const limit = Math.floor(s.limit / rules.tick + 1e-9) * rules.tick;
  const { data, error } = await ctx.db.from("paper_tournament_trades").insert({
    ...base, status: "pending", limit_price: limit, cancel_at: iso(now + Math.max(1, exit.cancelBars) * MIN), cost_usd: stake,
    plan: { atrPct: s.atrPct, tick: rules.tick } as unknown as Json,
  }).select("id").single();
  if (error) return { id: null, reason: error.message };
  ctx.fills.push(`LIMIT ${s.pair} buy ${limit} resting ${exit.cancelBars} min (${c.name}${exitCfg ? `, ${exitCfg.label}` : ""})`);
  return { id: data.id, reason: null };
}

async function enterSpot(ctx: Ctx, c: CandRow, cfg: SpotConfig) {
  const st = (c.state ?? {}) as { lastSignalAt?: Record<string, number>; lastClosedAt?: Record<string, number> };
  const seen = { ...(st.lastSignalAt ?? {}) };
  const startedAt = ms(c.started_at);
  for (const p of TOURNAMENT_PAIRS) seen[p.pair] = Math.max(seen[p.pair] ?? 0, startedAt);
  const sigs = await candidateSignals(ctx.m, cfg, seen);
  const cooldown = cfg.signal.kind === "hedge" ? (cfg.signal.params.cooldown_bars + 1) * MIN : 0;
  for (const s of sigs.sort((a, b) => a.t - b.t)) {
    seen[s.pair] = Math.max(seen[s.pair] ?? 0, s.t);
    if (ctx.m.now - s.t > SIGNAL_MAX_AGE_MS) continue;
    if (s.t < (st.lastClosedAt?.[s.pair] ?? 0) + cooldown) continue;
    const r = await openSpotEntry(ctx, c, cfg, s, null);
    if (r.reason) ctx.notes.push(`${c.name} ${s.pair}: signal skipped, ${r.reason}`);
  }
  const { data: cur } = await ctx.db.from("paper_tournament_candidates").select("state").eq("id", c.id).maybeSingle();
  await ctx.db.from("paper_tournament_candidates").update({ state: { ...((cur?.state ?? {}) as Record<string, unknown>), lastSignalAt: seen } as Json }).eq("id", c.id);
}

/* -------------------------------------------------------- Kalshi handling */

async function manageKalshi(ctx: Ctx, t: TradeRow) {
  if (!(ms(t.closes_at) <= ctx.m.now)) return;
  const result = await kalshiResult(t.instrument);
  if (result === null) return;
  const won = (result === "yes") === (t.side === "yes");
  const net = kalshiNet({ contracts: num(t.qty), price: num(t.entry_price), feeUsd: num(t.entry_fee_usd), won });
  await ctx.db.from("paper_tournament_trades").update({ status: "closed", exit_price: won ? 1 : 0, exit_fee_usd: 0, net_usd: net, exit_reason: `settled ${result}`, closed_at: iso(ctx.m.now), exit_fill: { kind: "kalshi_settlement", result } as Json, updated_at: iso(ctx.m.now) }).eq("id", t.id).eq("status", "open");
  ctx.fills.push(`SETTLED ${t.instrument} ${t.side?.toUpperCase()} ${result}: net $${net.toFixed(2)}`);
}

export interface PlaybookKalshiHook {
  /** Playbook conditions on the model's features: only a match is taken. */
  readonly gate: (sample: { features: Record<string, number>; pWin: number; ev: number; ticker: string; asset: string; at: number }) => Promise<{ take: boolean; why: string[] }>;
  /** Called for every match, with the paper trade or the reason it was not taken. */
  readonly onResult: (r: { tradeId: string | null; reason: string | null; ticker: string; asset: string; at: number; why: string[]; features: Record<string, number> }) => Promise<void>;
}

/** One Kalshi scan for a model candidate: near-the-money markets 1-24h from close, real best ask and depth, real fee. */
export async function enterKalshi(ctx: Ctx, c: CandRow, cfg: KalshiConfig, hook: PlaybookKalshiHook | null): Promise<string[]> {
  const opened: string[] = [];
  const { data: mrow } = await ctx.db.from("backtests").select("result").eq("id", cfg.modelId).maybeSingle();
  const model = (mrow?.result as { model?: KalshiServingModel } | null)?.model;
  if (!model) { ctx.notes.push(`${c.name}: model not readable`); return opened; }
  const threshold = model.threshold + cfg.thresholdBump;
  const money = await committedUsd(ctx.db, c.id);
  let free = freeCashUsd(num(c.budget_usd), money.realised, money.committed);
  const equity = num(c.budget_usd) + money.realised;
  const { data: openRows } = await ctx.db.from("paper_tournament_trades").select("instrument").eq("candidate_id", c.id).eq("status", "open");
  const held = new Set((openRows ?? []).map((r) => r.instrument));
  let calls = 0;
  for (const s of EVENT_SERIES) {
    const pair = TOURNAMENT_PAIRS.find((p) => p.asset === s.asset)!.pair;
    const hourly = await ctx.m.candles(pair, 60, 200);
    const closed = hourly.filter((b) => b.t + HOUR <= ctx.m.now);
    if (closed.length < 170) { ctx.notes.push(`${s.asset}: not enough hourly bars`); continue; }
    const spot = closed.at(-1)!.c;
    const sigma = hourlySigma(closed.slice(-169).map((b) => b.c));
    if (!sigma) continue;
    const [markets, feeMult] = await Promise.all([kalshiOpenMarkets(s.series, ctx.m.now + HOUR, ctx.m.now + 24 * HOUR), kalshiFeeMultiplier(s.series)]);
    const byEvent = new Map<string, typeof markets>();
    for (const mk of markets) byEvent.set(mk.eventTicker, [...(byEvent.get(mk.eventTicker) ?? []), mk]);
    for (const evMarkets of byEvent.values()) {
      const strikeOf = (mk: (typeof markets)[number]) => (mk.strikeType === "less" ? mk.cap ?? 0 : mk.floor ?? 0);
      const near = nearStrikes(evMarkets.map((mk) => ({ mk, strike: strikeOf(mk) })).filter((x) => x.strike > 0), spot, cfg.nearPct, cfg.perEvent).map((x) => x.mk);
      for (const mk of near) {
        if (held.has(mk.ticker) || calls >= 30) continue;
        calls++;
        const ob = await kalshiOrderbook(mk.ticker);
        if (!ob) continue;
        const top = kalshiTopOfBook(ob);
        if (top.bid === null || top.ask === null) continue;
        const sample = kalshiSample({ strikeType: mk.strikeType, floor: mk.floor, cap: mk.cap, bid: top.bid, ask: top.ask, ts: ctx.m.now, closeMs: mk.closeMs, spot, sigma, feeMultiplier: feeMult });
        if (!sample) continue;
        const score = kalshiScore(model, sample);
        if (score.ev < threshold) continue;
        let why: string[] = [];
        const feats = { ...sample.f, p_win: score.pWin, ev: score.ev };
        if (hook) {
          const h = await hook.gate({ features: feats, pWin: score.pWin, ev: score.ev, ticker: mk.ticker, asset: s.asset, at: ctx.m.now });
          if (!h.take) continue;
          why = h.why;
        }
        const depth = sample.side === "yes" ? top.yesAskDepth : top.noAskDepth;
        const size = kalshiQuarterKelly({ p: score.pWin, price: sample.price, feeMultiplier: feeMult, equityUsd: Math.min(equity, free), depthContracts: depth });
        const refuse = size.contracts < 1 ? size.reason ?? "below one contract" : size.costUsd + size.feeUsd > free ? `free cash $${free.toFixed(2)} is below the order` : null;
        if (refuse) {
          if (hook) await hook.onResult({ tradeId: null, reason: refuse, ticker: mk.ticker, asset: s.asset, at: ctx.m.now, why, features: feats });
          continue;
        }
        const { data, error } = await ctx.db.from("paper_tournament_trades").insert({
          user_id: ctx.userId, candidate_id: c.id, playbook_entry_id: c.playbook_entry_id, venue: "kalshi", instrument: mk.ticker, side: sample.side, status: "open",
          signal_at: iso(ctx.m.now), placed_at: iso(ctx.m.now), opened_at: iso(ctx.m.now), entry_price: sample.price, qty: size.contracts, cost_usd: size.costUsd, entry_fee_usd: size.feeUsd,
          closes_at: iso(mk.closeMs), plan: { title: mk.title, maxLossUsd: size.costUsd + size.feeUsd, noStop: true } as Json,
          entry_fill: { kind: "kalshi_best_ask_within_depth", bestAsk: sample.price, contractsAtAsk: depth, bookReadAt: ob.readAt, feeMultiplier: feeMult, kelly: size.kelly } as Json,
          features: { ...sample.f, p_win: score.pWin, ev: score.ev, threshold, ...(why.length ? { playbook_why: why.join("; ") } : {}) } as unknown as Json,
        }).select("id").single();
        if (error) {
          ctx.notes.push(`${mk.ticker}: ${error.message}`);
          if (hook) await hook.onResult({ tradeId: null, reason: error.message, ticker: mk.ticker, asset: s.asset, at: ctx.m.now, why, features: feats });
          continue;
        }
        if (hook) await hook.onResult({ tradeId: data.id, reason: null, ticker: mk.ticker, asset: s.asset, at: ctx.m.now, why, features: feats });
        held.add(mk.ticker);
        free -= size.costUsd + size.feeUsd;
        opened.push(data.id);
        ctx.fills.push(`BUY ${mk.ticker} ${sample.side.toUpperCase()} ${size.contracts} @ $${sample.price.toFixed(2)} (${c.name})`);
      }
    }
  }
  return opened;
}

/* ------------------------------------------------- retire and replace */

async function nextChallenger(ctx: Ctx, retired: CandRow): Promise<{ config: CandidateConfig; key: string; ref: string | null; strategy: TournamentStrategy; name: string; venue: "kraken" | "kalshi"; category: "crypto" | "prediction" } | null> {
  const { data: tested } = await ctx.db.from("paper_tournament_candidates").select("strategy,config_key,name").eq("user_id", ctx.userId);
  const used = new Set((tested ?? []).map((t) => `${t.strategy}|${t.config_key}`));
  const names = (tested ?? []).map((t) => t.name);
  const cfg = retired.config as unknown as CandidateConfig;
  if (cfg.type === "kalshi") {
    for (let bump = cfg.thresholdBump + 0.02; bump <= 0.2 + 1e-9; bump += 0.02) {
      const key = `kalshi-model-thr+${bump.toFixed(2)}`;
      if (used.has(`kalshi_model|${key}`)) continue;
      return { config: { ...cfg, thresholdBump: Math.round(bump * 100) / 100 }, key, ref: KALSHI_MODEL_SCOPE, strategy: "kalshi_model", name: nextAgentName("Kalshi", names), venue: "kalshi", category: "prediction" };
    }
    return null;
  }
  const strategy = retired.strategy as "reentry" | "pullback" | "hedge";
  const [re, pb] = await Promise.all([strategyRule(ctx.db, REENTRY_ID), pullbackSignal(ctx.db, 5)]);
  for (const row of await rankedSweep(ctx.db, strategy)) {
    const key = `tf${row.tf}-${row.key}`;
    if (used.has(`${strategy}|${key}`)) continue;
    // Every family continues its own numbering (Re-entry7, Pullback3, Hedge Point3, ...); the configuration stays in config_key.
    const name = nextAgentName(AGENT_FAMILY[strategy], names);
    return { config: spotCfgFromSweep(row, signalFor(strategy, row.tf, re, pb)), key, ref: row.scope, strategy, name, venue: "kraken", category: "crypto" };
  }
  return null;
}

async function retireAndReplace(ctx: Ctx, acct: AcctRow) {
  const { data: rows } = await ctx.db.from("paper_tournament_candidates").select("*").eq("user_id", ctx.userId);
  let reserve = num((await ctx.db.from("paper_accounts").select("reserve_usd").eq("user_id", ctx.userId).single()).data?.reserve_usd ?? acct.reserve_usd);
  for (const c of (rows ?? []) as CandRow[]) {
    const money = await committedUsd(ctx.db, c.id);
    if (c.status === "retired") {
      // Cash left after the last open trade closed goes back to the reserve.
      const free = freeCashUsd(num(c.budget_usd), money.realised, money.committed);
      if (money.committed === 0 && free > 0.005) {
        reserve = r2(reserve + free);
        await ctx.db.from("paper_tournament_candidates").update({ budget_usd: r2(num(c.budget_usd) - free) }).eq("id", c.id);
        await ctx.db.from("paper_accounts").update({ reserve_usd: reserve }).eq("user_id", ctx.userId);
        await log(ctx.db, ctx.userId, "returned", `${c.name}: $${free.toFixed(2)} returned to the reserve after its last trade closed`, c.id);
      }
      continue;
    }
    if (c.origin === "playbook") continue;
    const stats = candidateStats(money.closed, num(c.budget_usd), ms(c.started_at), ctx.m.now);
    const r = retirementCheck(stats);
    if (!r.retire) continue;
    const free = Math.max(0, freeCashUsd(num(c.budget_usd), money.realised, money.committed));
    const next = await nextChallenger(ctx, c);
    const now = iso(ctx.m.now);
    await ctx.db.from("paper_tournament_candidates").update({ status: "retired", retired_at: now, retired_reason: r.reason }).eq("id", c.id).eq("status", "running");
    await log(ctx.db, ctx.userId, "retired", `${c.name} retired: ${r.reason}`, c.id, { stats });
    if (!next) {
      reserve = r2(reserve + free);
      await ctx.db.from("paper_tournament_candidates").update({ budget_usd: r2(num(c.budget_usd) - free) }).eq("id", c.id);
      await ctx.db.from("paper_accounts").update({ reserve_usd: reserve }).eq("user_id", ctx.userId);
      await log(ctx.db, ctx.userId, "note", `No untested configuration left for ${c.name}; $${free.toFixed(2)} moved to the reserve`, c.id);
      continue;
    }
    const f = challengerFunding(free, reserve);
    const { data: made, error } = await ctx.db.from("paper_tournament_candidates").insert({
      user_id: ctx.userId, slot: `${c.slot}:r${ctx.m.now}`, name: next.name, strategy: next.strategy, venue: next.venue, category: next.category, origin: "challenger",
      config: next.config as unknown as Json, config_key: next.key, source_ref: next.ref, initial_budget_usd: f.budgetUsd, budget_usd: f.budgetUsd, stake_usd: c.stake_usd, started_at: now, replaces: c.id,
    }).select("id").single();
    if (error) { ctx.notes.push(`challenger for ${c.name}: ${error.message}`); continue; }
    reserve = r2(reserve - f.fromReserveUsd);
    await ctx.db.from("paper_tournament_candidates").update({ replaced_by: made.id, budget_usd: r2(num(c.budget_usd) - f.fromRetiredUsd) }).eq("id", c.id);
    await ctx.db.from("paper_accounts").update({ reserve_usd: reserve }).eq("user_id", ctx.userId);
    await log(ctx.db, ctx.userId, "replaced", `${next.name} replaces ${c.name} with $${f.budgetUsd.toFixed(2)} ($${f.fromRetiredUsd.toFixed(2)} from its remaining budget, $${f.fromReserveUsd.toFixed(2)} from the reserve)`, made.id, { replaces: c.id, ...f });
  }
}

/* --------------------------------------------------------- promotion */

async function promoteWinners(ctx: Ctx) {
  const { data: rows } = await ctx.db.from("paper_tournament_candidates").select("*").eq("user_id", ctx.userId).eq("status", "running").neq("origin", "playbook");
  for (const c of (rows ?? []) as CandRow[]) {
    const st = (c.state ?? {}) as { promotedAt?: number };
    if (st.promotedAt) continue;
    const money = await committedUsd(ctx.db, c.id);
    if (money.closed.length < 100) continue;
    const stats = candidateStats(money.closed, num(c.initial_budget_usd), ms(c.started_at), ctx.m.now);
    const mc = monteCarlo(money.closed.map((t) => ({ pair: c.id, openedAt: t.openedAt, closedAt: t.closedAt, pnlUsd: t.netUsd })), { startEquityUsd: num(c.initial_budget_usd), floorUsd: num(c.initial_budget_usd) * 0.5, resamples: 2000, seed: 7 });
    const g = gateStatus({ stats, trades: money.closed, budgetUsd: num(c.initial_budget_usd), stakeUsd: num(c.stake_usd), startedAt: ms(c.started_at), now: ctx.m.now, pLoss90: mc.pLoss90 });
    if (g.state !== "playbook") continue;
    try {
      const { promoteCandidate } = await import("@/lib/playbook.server");
      const n = await promoteCandidate(ctx.db, ctx.userId, c, { stats, pLoss90: mc.pLoss90, gate: g.full }, ctx.m.now);
      await ctx.db.from("paper_tournament_candidates").update({ state: { ...((c.state ?? {}) as Record<string, unknown>), promotedAt: ctx.m.now } as Json }).eq("id", c.id);
      await log(ctx.db, ctx.userId, "promoted", `${c.name} passed the full gate: ${n} Playbook entr${n === 1 ? "y" : "ies"} added`, c.id, { stats });
    } catch (e) {
      ctx.notes.push(`promotion ${c.name}: ${e instanceof Error ? e.message : e}`);
    }
  }
}

/* ------------------------------------------------------ weekly retune */

const RETUNE_GRID = (): SweepConfig[] => sweepGrid().filter((c) =>
  hasStopAndTrail(c) && (c.order === "taker" || (c.order === "maker_all" && c.cancelBars === 1)) &&
  (c.trail.kind === "pct" ? c.trail.pct === 3 : c.trail.kind === "atr" ? c.trail.mult === 2 : c.trail.kind === "after_1r") &&
  (c.tpPct === null || c.tpPct === 7.5));

/**
 * Walk-forward on hourly prices: each configuration replays the last 12
 * months of hourly signals; the pick is the best TRAIN net (pickOnTrain) and
 * is judged only forward, as a small challenger. Re-entry and Pullback only
 * (Hedge Point needs minute data and is retuned offline).
 */
async function weeklyRetune(ctx: Ctx) {
  const now = ctx.m.now;
  const from = now - 380 * DAY;
  const rules = await ctx.m.rules();
  const re = await strategyRule(ctx.db, REENTRY_ID);
  const pb = await pullbackSignal(ctx.db, 60);
  const bars = new Map<string, SweepBars>();
  const cands: Record<"reentry" | "pullback", SweepCandidate[]> = { reentry: [], pullback: [] };
  for (const p of TOURNAMENT_PAIRS) {
    const h = await readCandles(ctx.db, p.pair, 60, from);
    const daily = await readCandles(ctx.db, p.pair, 1440, from - 720 * DAY);
    const closed = h.filter((b) => b.t + HOUR <= now);
    const r = rules.get(p.kraken);
    if (!r || closed.length < 500) continue;
    bars.set(p.pair, { pair: p.pair, t: Float64Array.from(closed.map((b) => b.t)), o: Float64Array.from(closed.map((b) => b.o)), h: Float64Array.from(closed.map((b) => b.h)), l: Float64Array.from(closed.map((b) => b.l)), c: Float64Array.from(closed.map((b) => b.c)), orderMin: r.orderMin, costMin: r.costMin, barMs: HOUR, tick: r.tick });
    const sig = reentrySignal(re, 60) as Extract<SpotSignalConfig, { kind: "reentry" }>;
    const rc = reentryCandidates(p.pair, closed, { ...sig, barMs: HOUR }).map((x) => x.t);
    const pc = pullbackCandidates(p.pair, closed, daily.filter((b) => b.t + DAY <= now), (pb as Extract<SpotSignalConfig, { kind: "pullback" }>).params, DEFAULT_TAKER_RATE).map((x) => x.t);
    const attach = (ts: number[]) => {
      const atr = atrPctSeries(closed, 14);
      const idx = new Map(closed.map((b, i) => [b.t + HOUR, i] as const));
      return ts.map((t) => { const i = idx.get(t)!; return { pair: p.pair, t, limit: closed[i]!.c, atrPct: atr[i] ?? null }; });
    };
    cands.reentry.push(...attach(rc));
    cands.pullback.push(...attach(pc));
  }
  const costs = { stakeUsd: SPOT_STAKE_USD, takerFee: ctx.m.fees.taker("XBTUSDC"), makerFee: ctx.m.fees.maker("XBTUSDC"), slippageBps: 0 };
  const baseYear = new Date(from).getUTCFullYear();
  const months = (new Date(now).getUTCFullYear() - baseYear) * 12 + new Date(now).getUTCMonth() + 1;
  const { data: tested } = await ctx.db.from("paper_tournament_candidates").select("strategy,config_key,name").eq("user_id", ctx.userId);
  const used = new Set((tested ?? []).map((t) => `${t.strategy}|${t.config_key}`));
  const names = (tested ?? []).map((t) => t.name);
  let reserve = num((await ctx.db.from("paper_accounts").select("reserve_usd").eq("user_id", ctx.userId).single()).data?.reserve_usd);
  for (const strategy of ["reentry", "pullback"] as const) {
    const cs = cands[strategy].sort((a, b) => a.t - b.t);
    const books = RETUNE_GRID().map((cfg) => ({ key: configKey(cfg), cfg, book: monthBook(runSweep({ bars, candidates: cs, cfg, costs }).trades, months, baseYear) }));
    const pick = pickOnTrain(books, months - 13, months - 1, 20);
    if (!pick) { await log(ctx.db, ctx.userId, "retuned", `${strategy}: weekly retune found no hourly configuration with 20 training trades`); continue; }
    if (!(pick.trainNet > 0)) { await log(ctx.db, ctx.userId, "retuned", `${strategy}: best hourly configuration ${pick.key} lost $${Math.abs(pick.trainNet).toFixed(2)} on training data, so no challenger was added`); continue; }
    const chosen = books.find((b) => b.key === pick.key)!;
    const key = `retune-tf60-${pick.key}`;
    if (used.has(`${strategy}|${key}`)) { await log(ctx.db, ctx.userId, "retuned", `${strategy}: weekly pick ${pick.key} is already in the tournament`); continue; }
    if (reserve < CHALLENGER_BUDGET_USD) { await log(ctx.db, ctx.userId, "retuned", `${strategy}: pick ${pick.key} not added, reserve $${reserve.toFixed(2)} is below $250`); continue; }
    const signal = strategy === "reentry" ? reentrySignal(re, 60) : pb;
    const config: SpotConfig = { type: "spot", signal, exit: toMinuteExit(chosen.cfg, 60), sweep: null };
    const agentName = nextAgentName(AGENT_FAMILY[strategy], names);
    const { data: made, error } = await ctx.db.from("paper_tournament_candidates").insert({
      user_id: ctx.userId, slot: `retune-${strategy}-${now}`, name: agentName, strategy, venue: "kraken", category: "crypto", origin: "retune",
      config: config as unknown as Json, config_key: key, source_ref: "weekly walk-forward on hourly prices", initial_budget_usd: CHALLENGER_BUDGET_USD, budget_usd: CHALLENGER_BUDGET_USD, stake_usd: SPOT_STAKE_USD, started_at: iso(now),
    }).select("id").single();
    if (error) { ctx.notes.push(`retune insert: ${error.message}`); continue; }
    reserve = r2(reserve - CHALLENGER_BUDGET_USD);
    names.push(agentName);
    await ctx.db.from("paper_accounts").update({ reserve_usd: reserve }).eq("user_id", ctx.userId);
    await log(ctx.db, ctx.userId, "retuned", `${strategy}: weekly pick ${pick.key} (train net $${pick.trainNet.toFixed(2)} over ${pick.trainTrades} trades) enters as ${agentName}, a $250 challenger research agent`, made.id);
  }
}

export { assetOfPair };
export type { Ctx as TournamentCtx, Market as TournamentMarket };
export { marketFor as tournamentMarket };
