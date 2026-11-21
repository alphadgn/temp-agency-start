import { agentName, nextAgentName, type AgentFamily } from "@/domain/strategy-names";
import { kalshiTakerFee } from "./kalshi-event-edge";
import { profitabilityGate, PROFIT_GATE, type GateResult, type SweepConfig } from "./exit-sweep";

/**
 * PAPER TOURNAMENT: the founder's $10,000 paper account split across
 * research agents (candidate setups), each with its own sub-budget and its own P&L. Pure rules
 * only (allocation, stats, judging, retirement, funding, book walks, sizing,
 * exit steps). Paper only: nothing here can reach a venue order.
 */

export const PAPER_ACCOUNT_USD = 10_000;
/** Founder's paper stake per spot trade (live stake is separate and unchanged). */
export const SPOT_STAKE_USD = 10;
export const KALSHI_MAX_STAKE_USD = 10;
export const KALSHI_KELLY_FRACTION = 0.25;
export const CHALLENGER_BUDGET_USD = 250;
export const INITIAL_RESERVE_USD = 1_500;
/** Retire after this many losing trades while net negative. */
export const RETIRE_AFTER_LOSSES = 10;
/** A candidate is judged only after this many closed trades AND days (whichever is later). */
export const JUDGE_MIN_TRADES = 50;
export const JUDGE_MIN_DAYS = 30;
/** Drawdown limit, share of the candidate's own sub-budget. */
export const SUB_BUDGET_DD_SHARE = PROFIT_GATE.maxDrawdownShareOfAccount;
/** Real account view (reported, never blocking for paper). */
export const REAL_ACCOUNT_USD = 27.94;
/** The founder's live stake (raised from $4 to $6 on 2026-11-01). */
export const REAL_STAKE_USD = 6;
const DAY = 86_400_000;

export type TournamentStrategy = "reentry" | "pullback" | "hedge" | "kalshi_model";

export type InitialSource =
  | { readonly kind: "sweep"; readonly strategy: "reentry" | "pullback" | "hedge"; readonly rank: number }
  | { readonly kind: "paper_copy" }
  | { readonly kind: "kalshi_model" };

export interface InitialSlot {
  readonly slot: string;
  readonly name: string;
  readonly strategy: TournamentStrategy;
  readonly venue: "kraken" | "kalshi";
  readonly category: "crypto" | "prediction";
  readonly budgetUsd: number;
  readonly source: InitialSource;
}

const sweepSlot = (strategy: "reentry" | "pullback" | "hedge", rank: number, budgetUsd: number, family: AgentFamily): InitialSlot => ({
  slot: `${strategy}-sweep-${rank}`,
  name: agentName(family, rank),
  strategy,
  venue: "kraken",
  category: "crypto",
  budgetUsd,
  source: { kind: "sweep", strategy, rank },
});

/* ------------------------------------------------------------- naming */

/**
 * Research agents (the tournament's entrants) are numbered per family by the
 * naming source (`src/domain/strategy-names.ts`): Re-entry1..5 = sweep order,
 * Re-entry6 = limit + trail, Pullback1-2, Hedge Point1-2, Kalshi1.
 */
export const reentryAgentName = (n: number): string => agentName("Re-entry", n);

/** The next Re-entry number after every one already used (retired agents included), so numbers are never reused. */
export function nextReentryAgentName(names: readonly string[]): string {
  return nextAgentName("Re-entry", names);
}

/** The family a tournament strategy's agents are numbered in. */
export const AGENT_FAMILY: Record<TournamentStrategy, AgentFamily> = { reentry: "Re-entry", pullback: "Pullback", hedge: "Hedge Point", kalshi_model: "Kalshi" };

/* ---------------------------------------------- prediction-market opt-in */

export const PREDICTION_OFF_TEXT = "Off: turn on prediction-market betting to use";

/** A prediction-market research agent or Playbook entry trades (even on paper) only after the holder opts in. */
export function agentMayTrade(category: string, predictionMarketsOn: boolean): boolean {
  return category !== "prediction" || predictionMarketsOn;
}

/** The founder's accepted starting split (Q6). */
export const INITIAL_SLOTS: readonly InitialSlot[] = [
  ...[1, 2, 3, 4, 5].map((r) => sweepSlot("reentry", r, 600, "Re-entry")),
  { slot: "reentry-limit-trail-paper", name: reentryAgentName(6), strategy: "reentry", venue: "kraken", category: "crypto", budgetUsd: 1_000, source: { kind: "paper_copy" } },
  ...[1, 2].map((r) => sweepSlot("hedge", r, 500, "Hedge Point")),
  ...[1, 2].map((r) => sweepSlot("pullback", r, 500, "Pullback")),
  { slot: "kalshi-model", name: agentName("Kalshi", 1), strategy: "kalshi_model", venue: "kalshi", category: "prediction", budgetUsd: 2_500, source: { kind: "kalshi_model" } },
];

export function allocationTotal(slots: readonly InitialSlot[] = INITIAL_SLOTS, reserveUsd = INITIAL_RESERVE_USD): number {
  return slots.reduce((a, s) => a + s.budgetUsd, 0) + reserveUsd;
}

/** A sweep row may enter only with BOTH a stop-loss and a trailing stop (house stop rule). */
export function hasStopAndTrail(cfg: Pick<SweepConfig, "stop" | "trail">): boolean {
  return cfg.trail.kind !== "off" && (cfg.stop.kind === "pct" ? cfg.stop.pct > 0 : cfg.stop.mult > 0);
}

/* ------------------------------------------------------------- statistics */

export interface ClosedTrade {
  readonly openedAt: number;
  readonly closedAt: number;
  readonly netUsd: number;
}

export interface CandidateStats {
  readonly trades: number;
  readonly wins: number;
  readonly losses: number;
  readonly netUsd: number;
  readonly profitFactor: number | null;
  readonly winRate: number | null;
  readonly maxDrawdownUsd: number;
  /** Max drawdown as a share of the sub-budget. */
  readonly drawdownShare: number | null;
  readonly daysRunning: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10_000) / 10_000;

export function candidateStats(trades: readonly ClosedTrade[], budgetUsd: number, startedAt: number, now: number): CandidateStats {
  const s = [...trades].sort((a, b) => a.closedAt - b.closedAt);
  let eq = 0, peak = 0, dd = 0, gw = 0, gl = 0, wins = 0, losses = 0;
  for (const t of s) {
    eq += t.netUsd;
    if (eq > peak) peak = eq;
    if (peak - eq > dd) dd = peak - eq;
    if (t.netUsd > 0) { gw += t.netUsd; wins++; } else { gl -= t.netUsd; losses++; }
  }
  const n = s.length;
  return {
    trades: n,
    wins,
    losses,
    netUsd: r2(eq),
    profitFactor: gl > 0 ? r2(gw / gl) : gw > 0 ? 99 : null,
    winRate: n ? r4(wins / n) : null,
    maxDrawdownUsd: r2(dd),
    drawdownShare: budgetUsd > 0 ? r4(dd / budgetUsd) : null,
    daysRunning: Math.max(0, Math.floor((now - startedAt) / DAY)),
  };
}

/* --------------------------------------------------------------- judging */

export type GateState = "not_enough" | "screen_failing" | "provisional" | "failing" | "passing" | "playbook";

export interface GateStatus {
  readonly state: GateState;
  readonly label: string;
  readonly reasons: string[];
}

/** Tier 1 paper screen (founder, 2026-11-01): 7 days AND 12 closed trades. Label only, never live. */
export const PROVISIONAL_MIN_DAYS = 7;
export const PROVISIONAL_MIN_TRADES = 12;

const money = (v: number) => `${v < 0 ? "-" : ""}$${Math.abs(v).toFixed(2)}`;

/** Net above $0, profit factor at least 1.2, drawdown within 8.5% of the sub-budget. */
function screenReasons(stats: CandidateStats, budgetUsd: number): string[] {
  const reasons: string[] = [];
  if (!(stats.netUsd > 0)) reasons.push(`net ${money(stats.netUsd)} is not above $0`);
  if (stats.profitFactor === null || stats.profitFactor < PROFIT_GATE.minProfitFactor) reasons.push(`profit factor ${stats.profitFactor ?? "n/a"} is below 1.2`);
  const ddLimit = budgetUsd * SUB_BUDGET_DD_SHARE;
  if (stats.maxDrawdownUsd > ddLimit + 1e-9) reasons.push(`max drawdown ${money(stats.maxDrawdownUsd)} exceeds 8.5% of its ${money(budgetUsd)} budget (${money(ddLimit)})`);
  return reasons;
}

/** Equal 30-day windows from the start, completed ones only: the forward "test windows". */
export function forwardWindows(trades: readonly ClosedTrade[], startedAt: number, now: number): { windows: number; positive: number } {
  const n = Math.floor((now - startedAt) / (30 * DAY));
  let positive = 0;
  for (let w = 0; w < n; w++) {
    const a = startedAt + w * 30 * DAY, b = a + 30 * DAY;
    const net = trades.filter((t) => t.closedAt >= a && t.closedAt < b).reduce((x, t) => x + t.netUsd, 0);
    if (net > 0) positive++;
  }
  return { windows: n, positive };
}

/**
 * A candidate's gate status. Before 50 closed trades AND 30 days it is "not
 * enough trades yet". After that it is judged on net, profit factor and
 * drawdown against 8.5% of its own sub-budget; the full profitability gate
 * (100+ trades, windows, 90-day loss chance) decides Playbook promotion.
 */
export function gateStatus(args: {
  readonly stats: CandidateStats;
  readonly trades: readonly ClosedTrade[];
  readonly budgetUsd: number;
  readonly stakeUsd: number;
  readonly startedAt: number;
  readonly now: number;
  /** 90-day loss chance from the Monte Carlo, or null when not computed. */
  readonly pLoss90: number | null;
}): GateStatus & { readonly full: GateResult | null } {
  const { stats } = args;
  if (stats.trades < JUDGE_MIN_TRADES || stats.daysRunning < JUDGE_MIN_DAYS) {
    // Tier 1: the 7-day paper screen. A dashboard label only: it never
    // promotes to the Playbook and never reaches live money.
    if (stats.trades >= PROVISIONAL_MIN_TRADES && stats.daysRunning >= PROVISIONAL_MIN_DAYS) {
      const screen = screenReasons(stats, args.budgetUsd);
      const toFull = `${stats.trades} of ${JUDGE_MIN_TRADES} trades, ${stats.daysRunning} of ${JUDGE_MIN_DAYS} days toward judging`;
      if (screen.length > 0) return { state: "screen_failing", label: `Failed the 7-day screen (${toFull})`, reasons: screen, full: null };
      return { state: "provisional", label: `Provisional: passed the 7-day screen, paper only (${toFull})`, reasons: [], full: null };
    }
    return {
      state: "not_enough",
      label: `Not enough trades yet (${stats.trades} of ${PROVISIONAL_MIN_TRADES} trades and ${stats.daysRunning} of ${PROVISIONAL_MIN_DAYS} days for the 7-day screen; ${JUDGE_MIN_TRADES} trades and ${JUDGE_MIN_DAYS} days to be judged)`,
      reasons: [],
      full: null,
    };
  }
  const reasons: string[] = [];
  if (!(stats.netUsd > 0)) reasons.push(`net ${money(stats.netUsd)} is not above $0`);
  if (stats.profitFactor === null || stats.profitFactor < PROFIT_GATE.minProfitFactor) reasons.push(`profit factor ${stats.profitFactor ?? "n/a"} is below 1.2`);
  const ddLimit = args.budgetUsd * SUB_BUDGET_DD_SHARE;
  if (stats.maxDrawdownUsd > ddLimit + 1e-9) reasons.push(`max drawdown ${money(stats.maxDrawdownUsd)} exceeds 8.5% of its ${money(args.budgetUsd)} budget (${money(ddLimit)})`);
  const win = forwardWindows(args.trades, args.startedAt, args.now);
  const full = profitabilityGate(
    { netPnlUsd: stats.netUsd, profitFactor: stats.profitFactor, trades: stats.trades, positiveWindows: win.positive, windows: win.windows, pLoss90: args.pLoss90, maxDrawdownUsd: stats.maxDrawdownUsd },
    args.budgetUsd,
    args.stakeUsd,
  );
  if (reasons.length > 0) return { state: "failing", label: "Judged: failing", reasons, full };
  if (full.pass) return { state: "playbook", label: "Passed the full gate: in the Playbook", reasons: [], full };
  return { state: "passing", label: "Judged: passing, not yet the full gate", reasons: full.reasons, full };
}

/** The real-account view: drawdown scaled from the paper stake to the real live stake (REAL_STAKE_USD), against 8.5% of $27.94. Reported only. */
export function realAccountView(maxDrawdownUsd: number, stakeUsd: number): { scaledDrawdownUsd: number; limitUsd: number; fits: boolean } {
  const scaled = stakeUsd > 0 ? r2(maxDrawdownUsd * (REAL_STAKE_USD / stakeUsd)) : 0;
  const limit = r2(REAL_ACCOUNT_USD * SUB_BUDGET_DD_SHARE);
  return { scaledDrawdownUsd: scaled, limitUsd: limit, fits: scaled <= limit + 1e-9 };
}

/* ------------------------------------------------------------ retirement */

export function retirementCheck(stats: Pick<CandidateStats, "losses" | "netUsd">): { retire: boolean; reason: string | null } {
  if (stats.losses >= RETIRE_AFTER_LOSSES && stats.netUsd < 0) {
    return { retire: true, reason: `${stats.losses} losing trades while net ${money(stats.netUsd)} (below $0)` };
  }
  return { retire: false, reason: null };
}

/** A replacement challenger: the retired candidate's free cash plus a $250 slice of the reserve (while it lasts). */
export function challengerFunding(retiredFreeCashUsd: number, reserveUsd: number): { budgetUsd: number; fromRetiredUsd: number; fromReserveUsd: number } {
  const fromRetired = r2(Math.max(0, retiredFreeCashUsd));
  const fromReserve = r2(Math.max(0, Math.min(CHALLENGER_BUDGET_USD, reserveUsd)));
  return { budgetUsd: r2(fromRetired + fromReserve), fromRetiredUsd: fromRetired, fromReserveUsd: fromReserve };
}

/** Free cash of a candidate: allocation plus realised net, less the cost of what is open or resting. */
export function freeCashUsd(budgetUsd: number, realisedNetUsd: number, committedUsd: number): number {
  return r2(budgetUsd + realisedNetUsd - committedUsd);
}

/* -------------------------------------------------------------- book walk */

export interface BookLevel {
  readonly price: number;
  readonly qty: number;
}

export interface BookWalk {
  readonly qty: number;
  readonly avgPrice: number | null;
  readonly notional: number;
  readonly levels: number;
  readonly complete: boolean;
}

/**
 * Walk a real order book side, best level first. Buy by quote amount (`usd`)
 * or sell a base quantity (`qty`). Incomplete when the visible book runs out.
 */
export function walkBook(levels: readonly BookLevel[], want: { readonly usd: number } | { readonly qty: number }): BookWalk {
  let qty = 0, notional = 0, used = 0;
  const byUsd = "usd" in want;
  const target = byUsd ? want.usd : want.qty;
  for (const l of levels) {
    if (!(l.price > 0) || !(l.qty > 0)) continue;
    const left = byUsd ? target - notional : target - qty;
    if (left <= 1e-12) break;
    const take = byUsd ? Math.min(l.qty, left / l.price) : Math.min(l.qty, left);
    qty += take;
    notional += take * l.price;
    used++;
  }
  const complete = byUsd ? notional >= target - 1e-9 : qty >= target - 1e-12;
  return { qty, avgPrice: qty > 0 ? notional / qty : null, notional, levels: used, complete };
}

/* -------------------------------------------------------- Kalshi sizing */

export interface KalshiSizing {
  readonly contracts: number;
  readonly costUsd: number;
  readonly feeUsd: number;
  readonly kelly: number;
  readonly reason: string | null;
}

/**
 * Quarter Kelly on the candidate's equity, capped at $10 a trade and at the
 * contracts resting at the best ask. A binary bought at price c pays $1, so
 * full Kelly is (p - c) / (1 - c) with c including the per-contract fee.
 */
export function kalshiQuarterKelly(args: { readonly p: number; readonly price: number; readonly feeMultiplier: number; readonly equityUsd: number; readonly depthContracts: number; readonly capUsd?: number }): KalshiSizing {
  const cap = args.capUsd ?? KALSHI_MAX_STAKE_USD;
  const none = (reason: string, kelly = 0): KalshiSizing => ({ contracts: 0, costUsd: 0, feeUsd: 0, kelly, reason });
  if (!(args.price > 0 && args.price < 1)) return none("no usable ask");
  const c = args.price + kalshiTakerFee(args.price, 1, args.feeMultiplier);
  const full = (args.p - c) / (1 - c);
  if (!(full > 0)) return none("no edge after the fee");
  const kelly = full * KALSHI_KELLY_FRACTION;
  const stake = Math.min(kelly * Math.max(0, args.equityUsd), cap, Math.max(0, args.depthContracts) * args.price);
  let n = Math.floor(stake / args.price + 1e-9);
  while (n > 0 && n * args.price + kalshiTakerFee(args.price, n, args.feeMultiplier) > cap + 1e-9) n--;
  if (n < 1) return none(args.depthContracts < 1 ? "no contracts at the best ask" : "quarter Kelly is below one contract", r4(kelly));
  return { contracts: n, costUsd: r4(n * args.price), feeUsd: kalshiTakerFee(args.price, n, args.feeMultiplier), kelly: r4(kelly), reason: null };
}

/* ------------------------------------------------------------ spot exits */

/** A position's exit plan, fixed at the fill (same rules as the sweep's walk). */
export interface SpotPlan {
  readonly order: SweepConfig["order"];
  readonly cancelBars: number;
  readonly tick: number;
  readonly fixedStop: number;
  /** Trailing distance as a fraction of the high, or null. */
  readonly trailDist: number | null;
  /** The high must reach this before the trail is on (0 = from entry). */
  readonly activation: number;
  readonly target: number | null;
}

/**
 * Paper-only stop and target variants a researcher can compare with today's
 * −4% stop. Live stops are not read from this list.
 */
export interface PaperStopTargetVariant {
  readonly id: string;
  readonly label: string;
  readonly stop: SweepConfig["stop"];
  readonly tpPct: number | null;
  readonly trail: SweepConfig["trail"];
}

export const PAPER_STOP_TARGET_VARIANTS: readonly PaperStopTargetVariant[] = [
  { id: "stop4-tp10", label: "−4% stop, +10% target", stop: { kind: "pct", pct: 4 }, tpPct: 10, trail: { kind: "pct", pct: 4 } },
  { id: "stop4-tp7_5", label: "−4% stop, +7.5% target", stop: { kind: "pct", pct: 4 }, tpPct: 7.5, trail: { kind: "pct", pct: 4 } },
  { id: "stop3-none", label: "−3% stop, no target", stop: { kind: "pct", pct: 3 }, tpPct: null, trail: { kind: "pct", pct: 3 } },
  { id: "stop2-tp5", label: "−2% stop, +5% target", stop: { kind: "pct", pct: 2 }, tpPct: 5, trail: { kind: "pct", pct: 2 } },
  { id: "atr2-tp10", label: "2× ATR stop, +10% target", stop: { kind: "atr", mult: 2 }, tpPct: 10, trail: { kind: "atr", mult: 2 } },
];

/** Today's paper plan, unchanged: the variant list is opt-in and paper only. */
export function paperVariantById(id: string | null | undefined): PaperStopTargetVariant | null {
  if (!id) return null;
  return PAPER_STOP_TARGET_VARIANTS.find((v) => v.id === id) ?? null;
}

/** Exit config for one paper variant. Order type and cancel window stay with the candidate. */
export function paperVariantExit(base: Pick<SweepConfig, "order" | "cancelBars">, variant: PaperStopTargetVariant): SweepConfig {
  return { order: base.order, cancelBars: base.cancelBars, stop: variant.stop, trail: variant.trail, tpPct: variant.tpPct };
}

/** Plans for every paper variant at one fill, so the researcher can compare them. Null plans are the ones that still need ATR. */
export function comparePaperStopPlans(
  base: Pick<SweepConfig, "order" | "cancelBars">,
  entry: number,
  atrPct: number | null,
  tick: number,
): { id: string; label: string; plan: SpotPlan | null }[] {
  return PAPER_STOP_TARGET_VARIANTS.map((variant) => ({
    id: variant.id,
    label: variant.label,
    plan: resolveSpotPlan(paperVariantExit(base, variant), entry, atrPct, tick),
  }));
}

export function resolveSpotPlan(cfg: SweepConfig, entry: number, atrPct: number | null, tick: number): SpotPlan | null {
  const stopPct = cfg.stop.kind === "pct" ? cfg.stop.pct : atrPct === null ? null : cfg.stop.mult * atrPct;
  const needsAtr = cfg.trail.kind === "atr" || cfg.trail.kind === "atr_after_1r";
  if (stopPct === null || !(stopPct > 0) || (needsAtr && atrPct === null) || !(entry > 0)) return null;
  const trailDist = cfg.trail.kind === "off" ? null
    : cfg.trail.kind === "pct" ? cfg.trail.pct / 100
    : cfg.trail.kind === "atr" || cfg.trail.kind === "atr_after_1r" ? (cfg.trail.mult * atrPct!) / 100
    : stopPct / 100;
  const activation = cfg.trail.kind === "after_1r" || cfg.trail.kind === "atr_after_1r" ? entry * (1 + stopPct / 100) : 0;
  return {
    order: cfg.order,
    cancelBars: cfg.cancelBars,
    tick,
    fixedStop: entry * (1 - stopPct / 100),
    trailDist,
    activation,
    target: cfg.tpPct === null ? null : entry * (1 + cfg.tpPct / 100),
  };
}

export interface MinuteBar {
  readonly t: number;
  readonly o: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
}

/** First bar whose low trades THROUGH a buy limit by at least one tick. */
export function limitFillBar(limit: number, tick: number, bars: readonly MinuteBar[]): MinuteBar | null {
  for (const b of bars) if (b.l <= limit - tick + 1e-12) return b;
  return null;
}

export interface SpotPosState {
  readonly high: number;
  /** Bar on which a maker entry filled: its high never moves the trail and it cannot take profit. */
  readonly fillBarT: number | null;
  /** A maker stop resting as a sell limit (maker everything). */
  readonly stopLimit: { readonly level: number; readonly deadline: number; readonly reason: "fixed_stop" | "trailing_stop" } | null;
}

export type ExitAction =
  | { readonly kind: "none" }
  /** A taker exit: the caller walks the real bid book, never better than `level`. */
  | { readonly kind: "taker"; readonly level: number; readonly reason: "fixed_stop" | "trailing_stop" | "take_profit" }
  /** A maker sell limit filled at `price`. */
  | { readonly kind: "maker"; readonly price: number; readonly reason: "fixed_stop" | "trailing_stop" | "take_profit" }
  /** The maker stop limit was not traded through in time: leave at market. */
  | { readonly kind: "fallback"; readonly reason: "fixed_stop" | "trailing_stop" };

export function currentStop(plan: SpotPlan, high: number): { stop: number; trailing: boolean } {
  const trail = plan.trailDist !== null && high >= plan.activation ? high * (1 - plan.trailDist) : -Infinity;
  return { stop: Math.max(plan.fixedStop, trail), trailing: trail > plan.fixedStop + 1e-12 };
}

/**
 * One completed minute bar against an open position. Stop first on a shared
 * bar; a maker take-profit fills only when the high trades through it; the
 * trail moves only on completed highs.
 */
export function stepSpotBar(plan: SpotPlan, s: SpotPosState, b: MinuteBar): { state: SpotPosState; action: ExitAction } {
  if (s.stopLimit) {
    if (b.t >= s.stopLimit.deadline) return { state: s, action: { kind: "fallback", reason: s.stopLimit.reason } };
    if (b.h >= s.stopLimit.level + plan.tick - 1e-12) return { state: s, action: { kind: "maker", price: s.stopLimit.level, reason: s.stopLimit.reason } };
    return { state: s, action: { kind: "none" } };
  }
  const { stop, trailing } = currentStop(plan, s.high);
  if (b.l <= stop) {
    const reason = trailing ? "trailing_stop" : "fixed_stop";
    if (plan.order !== "maker_all") {
      const level = s.fillBarT === b.t ? stop : Math.min(stop, b.o);
      return { state: s, action: { kind: "taker", level, reason } };
    }
    const level = Math.ceil(stop / plan.tick - 1e-9) * plan.tick;
    return { state: { ...s, stopLimit: { level, deadline: b.t + 60_000 + plan.cancelBars * 60_000, reason } }, action: { kind: "none" } };
  }
  const makerTp = plan.order !== "taker";
  if (plan.target !== null && s.fillBarT !== b.t && b.h >= (makerTp ? plan.target + plan.tick - 1e-12 : plan.target)) {
    return { state: s, action: makerTp ? { kind: "maker", price: plan.target, reason: "take_profit" } : { kind: "taker", level: plan.target, reason: "take_profit" } };
  }
  const high = s.fillBarT !== b.t && b.h > s.high ? b.h : s.high;
  return { state: { ...s, high }, action: { kind: "none" } };
}

/** Net of a closed spot trade after both fees. */
export function spotNet(args: { readonly qty: number; readonly entry: number; readonly exit: number; readonly entryFeeUsd: number; readonly exitFeeRate: number }): { proceeds: number; exitFeeUsd: number; netUsd: number } {
  const proceeds = args.qty * args.exit;
  const exitFee = proceeds * args.exitFeeRate;
  return { proceeds: r4(proceeds), exitFeeUsd: r4(exitFee), netUsd: r4(proceeds - args.qty * args.entry - args.entryFeeUsd - exitFee) };
}

/** Kalshi settlement: $1 a contract on a win, nothing on a loss; the most it can lose is the premium plus the fee. */
export function kalshiNet(args: { readonly contracts: number; readonly price: number; readonly feeUsd: number; readonly won: boolean }): number {
  return r4(args.contracts * ((args.won ? 1 : 0) - args.price) - args.feeUsd);
}
