import { minimumOrderUsd } from "./exit-guard";
import { emaSeries, isWickRetest, type Candle } from "./indicators";
import { monteCarlo, tradeStats, type MonteCarloResult, type TradeStats } from "./probability";
import { evaluatePullback, type PullbackParams } from "./pullback";
import { atrWilderSeries, flowImbalance, relativeVolume, MINUTE_MS, type FlowBar } from "./order-flow";
import { INITIAL_MACHINE, afterClose, flowLevelIndex, planHedgeEntry, shortsPermitted, stepBar, type HedgeMachine, type HedgeParams } from "./hedge-point";

/**
 * Exit-configuration BACKTEST: a strategy's own entry signals, replayed with a
 * fixed take-profit / fixed stop / trailing stop set measured on the trade
 * amount (spot, no leverage, so equal to price %). Pure. A simulation, never a
 * trading record, and never a claim of profitability.
 *
 * Rules (all conservative):
 * - Entries are decided on closed bars only and fill at the open of the first
 *   1-minute bar at or after the decision, plus taker slippage.
 * - A bar that touches both a stop and the target counts as the stop.
 * - The trailing stop moves only on highs of completed bars.
 * - One open position per pair; a daily cap (when given) counts stakes per UTC day.
 * - A trade is skipped when the stake is below the venue minimum at that price.
 */

export interface ExitConfig {
  readonly stakeUsd: number;
  readonly takeProfitPct: number;
  readonly stopLossPct: number;
  /** Null = no trailing stop. */
  readonly trailingStopPct: number | null;
  /** How the take-profit leaves: a taker order (fee + slippage) or a maker limit (maker fee, no slippage). */
  readonly tpFill: "taker" | "maker";
  readonly takerFee: number;
  readonly makerFee: number;
  readonly slippageBps: number;
}

/** One pair's finest bars as columns (open time ascending). */
export interface PairBars {
  readonly pair: string;
  readonly t: Float64Array;
  readonly o: Float64Array;
  readonly h: Float64Array;
  readonly l: Float64Array;
  readonly c: Float64Array;
  /** Venue minimum, base units, and minimum cost in quote. */
  readonly orderMin: number;
  readonly costMin: number | null;
  /** Bar length, ms (1-minute bars = 60,000). */
  readonly barMs: number;
}

export type ExitReason = "take_profit" | "fixed_stop" | "trailing_stop";

export interface ConfigTrade {
  readonly pair: string;
  readonly openedAt: number;
  readonly closedAt: number;
  readonly entry: number;
  readonly exit: number;
  readonly pnlUsd: number;
  /** Net % of the stake, after fees and slippage. */
  readonly netPct: number;
  readonly reason: ExitReason;
}

export interface Candidate {
  readonly pair: string;
  /** Decision time: the close of the signal bar, ms. */
  readonly t: number;
}

export interface RunResult {
  readonly trades: ConfigTrade[];
  /** Signal bars skipped because the stake was below the venue minimum. */
  readonly skippedMinimum: number;
  /** Distinct pair-days with at least one such skip. */
  readonly skippedMinimumPairDays: number;
  readonly skippedDailyCap: number;
  readonly skippedBusy: number;
  readonly openAtEnd: number;
  readonly candidates: number;
}

/** First index with t[i] >= x. */
export function lowerBound(t: Float64Array, x: number): number {
  let lo = 0, hi = t.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (t[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Walks one position forward from bar `i0` (entry at its open). Returns null
 * when no exit is hit before the data ends (an open position, not counted).
 */
export function walkPosition(b: PairBars, i0: number, cfg: ExitConfig): ConfigTrade | null {
  const slip = cfg.slippageBps / 10_000;
  const entry = b.o[i0]! * (1 + slip);
  const qty = cfg.stakeUsd / entry;
  const fixed = entry * (1 - cfg.stopLossPct / 100);
  const target = entry * (1 + cfg.takeProfitPct / 100);
  let high = entry;
  const entryFee = cfg.takerFee * cfg.stakeUsd;
  for (let i = i0; i < b.t.length; i++) {
    const trail = cfg.trailingStopPct === null ? -Infinity : high * (1 - cfg.trailingStopPct / 100);
    const stop = Math.max(fixed, trail);
    let exit: number | null = null;
    let fee = cfg.takerFee;
    let reason: ExitReason | null = null;
    if (b.l[i]! <= stop) {
      // Stop first when a bar touches both (conservative); a gap through fills at the open.
      const level = i === i0 ? stop : Math.min(stop, b.o[i]!);
      exit = level * (1 - slip);
      reason = trail > fixed + 1e-12 ? "trailing_stop" : "fixed_stop";
    } else if (b.h[i]! >= target) {
      if (cfg.tpFill === "maker") {
        exit = target;
        fee = cfg.makerFee;
      } else {
        exit = target * (1 - slip);
      }
      reason = "take_profit";
    }
    if (exit !== null && reason !== null) {
      const proceeds = qty * exit;
      const pnl = proceeds - cfg.stakeUsd - entryFee - fee * proceeds;
      return { pair: b.pair, openedAt: b.t[i0]!, closedAt: b.t[i]! + b.barMs, entry, exit, pnlUsd: pnl, netPct: (pnl / cfg.stakeUsd) * 100, reason };
    }
    // The bar is complete: only now may its high move the trailing stop.
    if (b.h[i]! > high) high = b.h[i]!;
  }
  return null;
}

const DAY_MS = 86_400_000;
const dayOf = (ms: number) => Math.floor(ms / DAY_MS);

/**
 * Replays candidates across pairs in time order with one open position per
 * pair, an optional per-day cap on stakes, an optional cooldown after a close,
 * and the venue minimum at the entry price.
 */
export function runConfig(args: {
  readonly bars: ReadonlyMap<string, PairBars>;
  readonly candidates: readonly Candidate[];
  readonly cfg: ExitConfig;
  readonly dailyCapUsd?: number | null;
  readonly cooldownMs?: number;
}): RunResult {
  const sorted = [...args.candidates].sort((a, b) => a.t - b.t);
  const busyUntil = new Map<string, number>();
  const spent = new Map<number, number>();
  const trades: ConfigTrade[] = [];
  let skippedMinimum = 0, skippedDailyCap = 0, skippedBusy = 0, openAtEnd = 0;
  const cooldown = args.cooldownMs ?? 0;
  const minDays = new Set<string>();
  for (const c of sorted) {
    const b = args.bars.get(c.pair);
    if (!b) continue;
    const free = busyUntil.get(c.pair) ?? -Infinity;
    if (c.t < free) { skippedBusy++; continue; }
    const i0 = lowerBound(b.t, c.t);
    if (i0 >= b.t.length) continue;
    const price = b.o[i0]!;
    const min = minimumOrderUsd({ orderMin: b.orderMin, costMin: b.costMin, price, usdRate: 1, feeRate: args.cfg.takerFee });
    if (min === null || args.cfg.stakeUsd < min) { skippedMinimum++; minDays.add(`${c.pair}|${dayOf(b.t[i0]!)}`); continue; }
    const day = dayOf(b.t[i0]!);
    if (args.dailyCapUsd != null && (spent.get(day) ?? 0) + args.cfg.stakeUsd > args.dailyCapUsd + 1e-9) { skippedDailyCap++; continue; }
    const tr = walkPosition(b, i0, args.cfg);
    spent.set(day, (spent.get(day) ?? 0) + args.cfg.stakeUsd);
    if (!tr) { openAtEnd++; busyUntil.set(c.pair, Infinity); continue; }
    trades.push(tr);
    busyUntil.set(c.pair, tr.closedAt + cooldown);
  }
  trades.sort((a, b) => a.closedAt - b.closedAt);
  return { trades, skippedMinimum, skippedMinimumPairDays: minDays.size, skippedDailyCap, skippedBusy, openAtEnd, candidates: sorted.length };
}

/* ---------------------------------------------------------------- reports */

export interface ConfigReport {
  readonly trades: number;
  readonly winRate: number | null;
  readonly avgWinUsd: number | null;
  readonly avgLossUsd: number | null;
  readonly expectancyUsd: number | null;
  readonly profitFactor: number | null;
  readonly netPnlUsd: number;
  readonly maxDrawdownUsd: number;
  readonly exits: { readonly take_profit: number; readonly fixed_stop: number; readonly trailing_stop: number; readonly trailingAvgNetPct: number | null };
  readonly fromMs: number | null;
  readonly toMs: number | null;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10_000) / 10_000;

export function reportOf(trades: readonly ConfigTrade[]): ConfigReport {
  const sorted = [...trades].sort((a, b) => a.closedAt - b.closedAt);
  let eq = 0, peak = 0, dd = 0, gw = 0, gl = 0, nw = 0, nl = 0;
  const exits = { take_profit: 0, fixed_stop: 0, trailing_stop: 0 };
  let trailPct = 0;
  for (const t of sorted) {
    eq += t.pnlUsd;
    peak = Math.max(peak, eq);
    dd = Math.max(dd, peak - eq);
    if (t.pnlUsd > 0) { gw += t.pnlUsd; nw++; } else { gl += -t.pnlUsd; nl++; }
    exits[t.reason]++;
    if (t.reason === "trailing_stop") trailPct += t.netPct;
  }
  const n = sorted.length;
  return {
    trades: n,
    winRate: n ? r4(nw / n) : null,
    avgWinUsd: nw ? r4(gw / nw) : null,
    avgLossUsd: nl ? r4(-gl / nl) : null,
    expectancyUsd: n ? r4(eq / n) : null,
    profitFactor: gl > 0 ? r2(gw / gl) : null,
    netPnlUsd: r2(eq),
    maxDrawdownUsd: r2(dd),
    exits: { ...exits, trailingAvgNetPct: exits.trailing_stop ? r2(trailPct / exits.trailing_stop) : null },
    fromMs: n ? Math.min(...sorted.map((t) => t.openedAt)) : null,
    toMs: n ? sorted[n - 1]!.closedAt : null,
  };
}

/** Cumulative net P&L, one point per UTC day (per week when the span exceeds 2,000 days), from `fromMs` to `toMs`. */
export function equityDaily(trades: readonly ConfigTrade[], fromMs: number, toMs: number): { d: string; pnl: number }[] {
  const first = dayOf(fromMs), last = dayOf(toMs);
  const step = last - first + 1 > 2000 ? 7 : 1;
  const byDay = new Map<number, number>();
  for (const t of trades) byDay.set(dayOf(t.closedAt), (byDay.get(dayOf(t.closedAt)) ?? 0) + t.pnlUsd);
  const out: { d: string; pnl: number }[] = [];
  let cum = 0;
  for (let d = first; d <= last; d++) {
    cum += byDay.get(d) ?? 0;
    if ((d - first) % step === step - 1 || d === last) out.push({ d: new Date(d * DAY_MS).toISOString().slice(0, 10), pnl: r2(cum) });
  }
  return out;
}

export interface WalkForwardSplit {
  readonly trainDays: number;
  readonly testDays: number;
  readonly inSample: ConfigReport;
  readonly outOfSample: ConfigReport;
  readonly windows: { readonly testFrom: string; readonly testTo: string; readonly trades: number; readonly netPnlUsd: number }[];
}

/**
 * Walk-forward split for a fixed configuration: nothing is fitted, so the
 * first `trainDays` are in-sample and every later `testDays` window is
 * out-of-sample, reported window by window.
 */
export function walkForwardSplit(trades: readonly ConfigTrade[], fromMs: number, toMs: number, trainDays = 365, testDays = 90): WalkForwardSplit {
  const cut = fromMs + trainDays * DAY_MS;
  const ins = trades.filter((t) => t.openedAt < cut);
  const oos = trades.filter((t) => t.openedAt >= cut);
  const windows: WalkForwardSplit["windows"][number][] = [];
  for (let s = cut; s < toMs; s += testDays * DAY_MS) {
    const e = Math.min(s + testDays * DAY_MS, toMs);
    const w = oos.filter((t) => t.openedAt >= s && t.openedAt < e);
    windows.push({ testFrom: new Date(s).toISOString().slice(0, 10), testTo: new Date(e).toISOString().slice(0, 10), trades: w.length, netPnlUsd: r2(w.reduce((a, t) => a + t.pnlUsd, 0)) });
  }
  return { trainDays, testDays, inSample: reportOf(ins), outOfSample: reportOf(oos), windows };
}

export function monteCarloOf(trades: readonly ConfigTrade[]): MonteCarloResult {
  return monteCarlo(trades, { startEquityUsd: 100, floorUsd: 30, resamples: 5000, seed: 7 });
}

export function statsOf(trades: readonly ConfigTrade[]): TradeStats {
  return tradeStats(trades);
}

/* ------------------------------------------------------------- bar helpers */

/** Aggregates 1-minute bars into `minutes` bars on UTC boundaries, filling quiet slots flat at the last close with zero volume. */
export function aggregate(b: { t: Float64Array; o: Float64Array; h: Float64Array; l: Float64Array; c: Float64Array; v: Float64Array }, minutes: number): Candle[] {
  const ms = minutes * MINUTE_MS;
  const out: Candle[] = [];
  let cur: { t: number; o: number; h: number; l: number; c: number; v: number } | null = null;
  for (let i = 0; i < b.t.length; i++) {
    const slot = Math.floor(b.t[i]! / ms) * ms;
    if (cur && slot !== cur.t) {
      out.push(cur);
      for (let s = cur.t + ms; s < slot; s += ms) out.push({ t: s, o: cur.c, h: cur.c, l: cur.c, c: cur.c, v: 0 });
      cur = null;
    }
    if (!cur) cur = { t: slot, o: b.o[i]!, h: b.h[i]!, l: b.l[i]!, c: b.c[i]!, v: b.v[i]! };
    else {
      if (b.h[i]! > cur.h) cur.h = b.h[i]!;
      if (b.l[i]! < cur.l) cur.l = b.l[i]!;
      cur.c = b.c[i]!;
      cur.v += b.v[i]!;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** Wilder RSI at every index (null during warm-up); equals `rsi()` on a long trailing window. */
export function rsiSeries(closes: readonly number[], period = 14): (number | null)[] {
  const out: (number | null)[] = new Array(closes.length).fill(null);
  if (closes.length < period + 1) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i]! - closes[i - 1]!;
    if (d > 0) g += d; else l -= d;
  }
  let ag = g / period, al = l / period;
  const val = () => (al === 0 ? (ag === 0 ? 50 : 100) : 100 - 100 / (1 + ag / al));
  out[period] = val();
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i]! - closes[i - 1]!;
    ag = (ag * (period - 1) + Math.max(d, 0)) / period;
    al = (al * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = val();
  }
  return out;
}

/* ---------------------------------------------------------------- signals */

/**
 * Re-entry entries on closed hourly bars, as the live rule reads them: the
 * gap between the mean of the last `meanBars` closes and the price, in
 * points; "both" takes a dip or a breakout of at least `floorPoints`, and RSI
 * at or below `rsiBuyBelow` is an extra way in (OR). A gap above 10 points is
 * refused as a data fault, as live.
 */
export function reentryCandidates(pair: string, hourly: readonly Candle[], rule: { floorPoints: number; meanBars: number; rsiPeriod: number; rsiBuyBelow: number | null; spotEntry: "dip" | "breakout" | "both"; logic: "or" | "and"; barMs?: number }): Candidate[] {
  const closes = hourly.map((b) => b.c);
  const rsis = rsiSeries(closes, rule.rsiPeriod);
  const out: Candidate[] = [];
  let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i]!;
    if (i >= rule.meanBars) sum -= closes[i - rule.meanBars]!;
    if (i < rule.meanBars - 1) continue;
    const mean = sum / rule.meanBars;
    const cost = closes[i]!;
    const edge = ((mean - cost) / cost) * 100;
    if (Math.abs(edge) > 10) continue;
    const points = rule.spotEntry === "dip" ? edge : rule.spotEntry === "breakout" ? -edge : Math.max(edge, -edge);
    const meanOk = points >= rule.floorPoints;
    const r = rsis[i];
    const rsiLevel = rule.spotEntry === "breakout" ? null : rule.rsiBuyBelow;
    const rsiOk = rsiLevel !== null && r !== null && r !== undefined && r <= rsiLevel;
    const enter = rule.logic === "and" && rsiLevel !== null ? meanOk && rsiOk : meanOk || rsiOk;
    if (enter) out.push({ pair, t: hourly[i]!.t + (rule.barMs ?? 3_600_000) });
  }
  return out;
}

/**
 * Perfect Pullback entries on closed intraday bars through the live checklist
 * (`evaluatePullback`, the last 200 closed bars and the closed daily candles).
 * Bars that are not a 9-EMA wick retest in a 9-over-20 stack cannot pass, so
 * only those reach the full checklist.
 */
export function pullbackCandidates(pair: string, intraday: readonly Candle[], daily: readonly Candle[], params: PullbackParams, checklistFeeRate: number): Candidate[] {
  const ms = params.timeframe_minutes * MINUTE_MS;
  const closes = intraday.map((b) => b.c);
  const fast = emaSeries(closes, params.ema_fast);
  const slow = emaSeries(closes, params.ema_slow);
  const window = Math.max(200, params.min_candles);
  const out: Candidate[] = [];
  let d = 0;
  for (let i = params.min_candles; i < intraday.length; i++) {
    const f = fast[i], s = slow[i];
    const bar = intraday[i]!;
    if (f == null || s == null || !(f > s) || !isWickRetest(bar, f)) continue;
    const decision = bar.t + ms;
    while (d < daily.length && daily[d]!.t + DAY_MS <= decision) d++;
    const setup = evaluatePullback({ intraday: intraday.slice(Math.max(0, i + 1 - window), i + 1), daily: daily.slice(Math.max(0, d - 720), d), params, feeRate: checklistFeeRate });
    if (setup.pass) out.push({ pair, t: decision });
  }
  return out;
}

/**
 * Hedge Point (Order-flow version) long entries over gap-filled 1-minute flow
 * bars, through the live state machine and entry plan. A signal starts the
 * machine's cooldown; the exit replay enforces one position per pair and the
 * cooldown after each close.
 */
export function hedgeCandidates(pair: string, bars: readonly FlowBar[], p: HedgeParams, fromMs: number): Candidate[] {
  const atrs = atrWilderSeries(bars, p.atr_period);
  const levelsAt = flowLevelIndex(bars, p.flow_level_lookback);
  const shorts = shortsPermitted(p, "live");
  const out: Candidate[] = [];
  let m: HedgeMachine = INITIAL_MACHINE;
  for (let i = 0; i < bars.length - 1; i++) {
    if (i < p.min_bars) continue;
    const bar = bars[i]!;
    const levels = levelsAt(i);
    const step = stepBar(m, {
      bar,
      prevClose: bars[i - 1]?.c ?? null,
      atr: atrs[i] ?? null,
      f: flowImbalance(bar),
      rv: relativeVolume(bars.slice(Math.max(0, i - p.rv_lookback), i + 1), p.rv_lookback),
      levels,
      regime: "flow",
      blockers: [],
      positionOpen: false,
    }, p, shorts);
    m = step.machine;
    if (!step.signal || step.signal.side !== "long") continue;
    const next = bars[i + 1]!;
    const plan = planHedgeEntry({ signal: step.signal, quote: { bid: next.o, ask: next.o, ageMs: 0 }, params: p, levels });
    if (!plan.ok) { m = { ...m, state: "cancelled", reason: plan.reason }; continue; }
    if (next.t >= fromMs) out.push({ pair, t: next.t });
    m = afterClose(m, bar.t + MINUTE_MS, p);
  }
  return out;
}
