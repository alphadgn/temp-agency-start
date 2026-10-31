import { minimumOrderUsd } from "./exit-guard";
import type { Candle } from "./indicators";
import type { PairBars } from "./exit-config-backtest";

/**
 * Exit and fee SWEEP (backtest only). A strategy's own entry signals replayed
 * across a grid of order types, stops, trailing stops and take-profits, with
 * maker-order realism, then judged out of sample by a walk-forward picker and
 * a fixed profitability gate. Pure. A simulation, never a trading record and
 * never a promise of profit.
 *
 * Conservative rules on top of `exit-config-backtest.ts`:
 * - A maker limit fills only when price trades THROUGH it by at least one
 *   tick, and an entry limit unfilled after N one-minute bars is cancelled
 *   (counted as a missed fill).
 * - On the bar a maker entry fills, a stop can hit but the take-profit cannot,
 *   and that bar's high never moves the trailing stop.
 * - "Maker everything": when a stop triggers, a sell limit is posted at the
 *   stop price; if it has not filled N bars later, the position leaves at
 *   market (taker + slippage) and the miss is counted.
 */

export type OrderMode = "taker" | "maker_entry_tp" | "maker_all";
export type StopSpec = { readonly kind: "pct"; readonly pct: number } | { readonly kind: "atr"; readonly mult: number };
export type TrailSpec =
  | { readonly kind: "off" }
  | { readonly kind: "pct"; readonly pct: number }
  | { readonly kind: "atr"; readonly mult: number }
  | { readonly kind: "after_1r" }
  /** Trail by mult × ATR(14) of the signal timeframe, placed only once the high reaches entry + 1R. */
  | { readonly kind: "atr_after_1r"; readonly mult: number };

export interface SweepConfig {
  readonly order: OrderMode;
  /** Minutes a maker limit may rest before it is cancelled (0 for taker). */
  readonly cancelBars: number;
  readonly stop: StopSpec;
  readonly trail: TrailSpec;
  /** Null = no take-profit (trailing only). */
  readonly tpPct: number | null;
}

export interface SweepCosts {
  readonly stakeUsd: number;
  readonly takerFee: number;
  readonly makerFee: number;
  readonly slippageBps: number;
}

export interface SweepBars extends PairBars {
  /** Price step, quote units. */
  readonly tick: number;
}

export interface SweepCandidate {
  readonly pair: string;
  /** Decision time (close of the signal bar), ms. */
  readonly t: number;
  /** Close of the signal bar: the maker entry limit. */
  readonly limit: number;
  /** ATR(14) of the signal timeframe at the decision, % of the close. Null in warm-up. */
  readonly atrPct: number | null;
}

export type SweepExitReason = "take_profit" | "fixed_stop" | "trailing_stop";

export interface SweepTrade {
  readonly pair: string;
  readonly openedAt: number;
  readonly closedAt: number;
  readonly pnlUsd: number;
  readonly reason: SweepExitReason;
}

export interface SweepRun {
  readonly trades: SweepTrade[];
  readonly candidates: number;
  readonly missedEntries: number;
  readonly makerExitFallbacks: number;
  readonly skippedMinimum: number;
  readonly skippedDailyCap: number;
  readonly skippedBusy: number;
  readonly skippedNoAtr: number;
  readonly openAtEnd: number;
}

export const MINUTE = 60_000;
const DAY = 86_400_000;

/* ------------------------------------------------------------------ labels */

export function stopLabel(s: StopSpec): string {
  return s.kind === "pct" ? `${s.pct}%` : `${s.mult}x ATR`;
}
export function trailLabel(t: TrailSpec): string {
  return t.kind === "off" ? "off" : t.kind === "pct" ? `${t.pct}%` : t.kind === "atr" ? `${t.mult}x ATR` : t.kind === "atr_after_1r" ? `${t.mult}x ATR after +1R` : "after +1R";
}
export function orderLabel(o: OrderMode, n: number): string {
  return o === "taker" ? "taker entry and exits" : o === "maker_entry_tp" ? `maker entry + maker TP, taker stops (cancel after ${n} bar${n === 1 ? "" : "s"})` : `maker everything (cancel after ${n} bar${n === 1 ? "" : "s"})`;
}
export function configKey(c: SweepConfig): string {
  const st = c.stop.kind === "pct" ? `sl${c.stop.pct}` : `sl${c.stop.mult}atr`;
  const tr = c.trail.kind === "off" ? "troff" : c.trail.kind === "pct" ? `tr${c.trail.pct}` : c.trail.kind === "atr" ? `tr${c.trail.mult}atr` : c.trail.kind === "atr_after_1r" ? `tr${c.trail.mult}atr1r` : "tr1r";
  const tp = c.tpPct === null ? "tpnone" : `tp${c.tpPct}`;
  const ord = c.order === "taker" ? "taker" : `${c.order === "maker_all" ? "makerall" : "makertp"}-n${c.cancelBars}`;
  return `${ord}-${st}-${tr}-${tp}`;
}

/* -------------------------------------------------------------------- grid */

export const GRID = {
  orders: [
    { order: "taker", cancelBars: 0 },
    { order: "maker_entry_tp", cancelBars: 1 },
    { order: "maker_entry_tp", cancelBars: 3 },
    { order: "maker_all", cancelBars: 1 },
    { order: "maker_all", cancelBars: 3 },
  ] as const,
  stops: [
    { kind: "pct", pct: 2 }, { kind: "pct", pct: 3 }, { kind: "pct", pct: 4 },
    { kind: "atr", mult: 1.5 }, { kind: "atr", mult: 2 }, { kind: "atr", mult: 3 },
  ] as readonly StopSpec[],
  trails: [
    { kind: "off" }, { kind: "pct", pct: 2 }, { kind: "pct", pct: 3 }, { kind: "pct", pct: 4 }, { kind: "pct", pct: 6 },
    { kind: "atr", mult: 2 }, { kind: "atr", mult: 3 }, { kind: "after_1r" },
  ] as readonly TrailSpec[],
  tps: [5, 7.5, 10, null] as readonly (number | null)[],
};

/**
 * Combinations that make no sense: a trailing stop tighter than the fixed stop
 * (same unit), and no take-profit with no trailing stop (nothing but the stop
 * could ever close it).
 */
export function sensible(stop: StopSpec, trail: TrailSpec, tpPct: number | null): boolean {
  if (tpPct === null && trail.kind === "off") return false;
  if (stop.kind === "pct" && trail.kind === "pct" && trail.pct < stop.pct) return false;
  if (stop.kind === "atr" && trail.kind === "atr" && trail.mult < stop.mult) return false;
  return true;
}

export function sweepGrid(): SweepConfig[] {
  const out: SweepConfig[] = [];
  for (const o of GRID.orders) for (const stop of GRID.stops) for (const trail of GRID.trails) for (const tpPct of GRID.tps) {
    if (!sensible(stop, trail, tpPct)) continue;
    out.push({ order: o.order, cancelBars: o.cancelBars, stop, trail, tpPct });
  }
  return out;
}

/* -------------------------------------------------------------- simulation */

function lowerBound(t: Float64Array, x: number): number {
  let lo = 0, hi = t.length;
  while (lo < hi) { const m = (lo + hi) >>> 1; if (t[m]! < x) lo = m + 1; else hi = m; }
  return lo;
}

interface WalkOut { trade: SweepTrade | null; missedEntry: boolean; fallback: boolean; noAtr: boolean; open: boolean }

/** One position from the decision `c` with entry search starting at bar `i0`. */
export function walkSweep(b: SweepBars, i0: number, c: SweepCandidate, cfg: SweepConfig, k: SweepCosts): WalkOut {
  const none = { trade: null, missedEntry: false, fallback: false, noAtr: false, open: false };
  const slip = k.slippageBps / 10_000;
  const len = b.t.length;
  const stopPct = cfg.stop.kind === "pct" ? cfg.stop.pct : c.atrPct === null ? null : cfg.stop.mult * c.atrPct;
  const needsAtr = cfg.trail.kind === "atr" || cfg.trail.kind === "atr_after_1r";
  if (stopPct === null || stopPct <= 0 || (needsAtr && c.atrPct === null)) return { ...none, noAtr: true };

  let iStart = i0;
  let entry: number;
  let entryFeeRate: number;
  let makerFillBar = -1;
  if (cfg.order === "taker") {
    entry = b.o[i0]! * (1 + slip);
    entryFeeRate = k.takerFee;
  } else {
    const limit = Math.floor(c.limit / b.tick + 1e-9) * b.tick;
    const deadline = c.t + cfg.cancelBars * b.barMs;
    let f = -1;
    for (let i = i0; i < len && b.t[i]! < deadline; i++) {
      if (b.l[i]! <= limit - b.tick + 1e-12) { f = i; break; }
    }
    if (f < 0) return { ...none, missedEntry: true };
    iStart = f;
    makerFillBar = f;
    entry = limit;
    entryFeeRate = k.makerFee;
  }

  const qty = k.stakeUsd / entry;
  const fixed = entry * (1 - stopPct / 100);
  const makerTp = cfg.order !== "taker";
  const target = cfg.tpPct === null ? Infinity : entry * (1 + cfg.tpPct / 100);
  const trailDist = cfg.trail.kind === "off" ? null
    : cfg.trail.kind === "pct" ? cfg.trail.pct / 100
    : cfg.trail.kind === "atr" || cfg.trail.kind === "atr_after_1r" ? (cfg.trail.mult * c.atrPct!) / 100
    : stopPct / 100;
  const activation = cfg.trail.kind === "after_1r" || cfg.trail.kind === "atr_after_1r" ? entry * (1 + stopPct / 100) : 0;
  let high = entry;
  const entryFee = entryFeeRate * k.stakeUsd;
  const close = (i: number, exit: number, feeRate: number, reason: SweepExitReason): WalkOut => {
    const proceeds = qty * exit;
    const pnl = proceeds - k.stakeUsd - entryFee - feeRate * proceeds;
    return { ...none, trade: { pair: b.pair, openedAt: b.t[iStart]!, closedAt: b.t[i]! + b.barMs, pnlUsd: pnl, reason } };
  };

  for (let i = iStart; i < len; i++) {
    const trailOn = trailDist !== null && high >= activation;
    const trail = trailOn ? high * (1 - trailDist) : -Infinity;
    const stop = Math.max(fixed, trail);
    if (b.l[i]! <= stop) {
      const reason: SweepExitReason = trail > fixed + 1e-12 ? "trailing_stop" : "fixed_stop";
      if (cfg.order !== "maker_all") {
        const level = i === iStart ? stop : Math.min(stop, b.o[i]!);
        return close(i, level * (1 - slip), k.takerFee, reason);
      }
      // Maker stop: a sell limit at the stop price, posted after this bar.
      const lvl = Math.ceil(stop / b.tick - 1e-9) * b.tick;
      const deadline = b.t[i]! + b.barMs + cfg.cancelBars * b.barMs;
      let j = i + 1;
      for (; j < len && b.t[j]! < deadline; j++) {
        if (b.h[j]! >= lvl + b.tick - 1e-12) return close(j, lvl, k.makerFee, reason);
      }
      if (j >= len) return { ...none, open: true };
      const out = close(j, b.o[j]! * (1 - slip), k.takerFee, reason);
      return { ...out, fallback: true };
    }
    if (i !== makerFillBar && b.h[i]! >= (makerTp ? target + b.tick - 1e-12 : target)) {
      return makerTp ? close(i, target, k.makerFee, "take_profit") : close(i, target * (1 - slip), k.takerFee, "take_profit");
    }
    if (i !== makerFillBar && b.h[i]! > high) high = b.h[i]!;
  }
  return { ...none, open: true };
}

export function runSweep(args: {
  readonly bars: ReadonlyMap<string, SweepBars>;
  readonly candidates: readonly SweepCandidate[];
  readonly cfg: SweepConfig;
  readonly costs: SweepCosts;
  readonly dailyCapUsd?: number | null;
  readonly cooldownMs?: number;
}): SweepRun {
  const busy = new Map<string, number>();
  const spent = new Map<number, number>();
  const trades: SweepTrade[] = [];
  let missedEntries = 0, makerExitFallbacks = 0, skippedMinimum = 0, skippedDailyCap = 0, skippedBusy = 0, skippedNoAtr = 0, openAtEnd = 0;
  const cooldown = args.cooldownMs ?? 0;
  for (const c of args.candidates) {
    const b = args.bars.get(c.pair);
    if (!b) continue;
    if (c.t < (busy.get(c.pair) ?? -Infinity)) { skippedBusy++; continue; }
    const i0 = lowerBound(b.t, c.t);
    if (i0 >= b.t.length) continue;
    const min = minimumOrderUsd({ orderMin: b.orderMin, costMin: b.costMin, price: b.o[i0]!, usdRate: 1, feeRate: args.costs.takerFee });
    if (min === null || args.costs.stakeUsd < min) { skippedMinimum++; continue; }
    const day = Math.floor(b.t[i0]! / DAY);
    if (args.dailyCapUsd != null && (spent.get(day) ?? 0) + args.costs.stakeUsd > args.dailyCapUsd + 1e-9) { skippedDailyCap++; continue; }
    const w = walkSweep(b, i0, c, args.cfg, args.costs);
    if (w.noAtr) { skippedNoAtr++; continue; }
    if (w.missedEntry) { missedEntries++; continue; }
    spent.set(day, (spent.get(day) ?? 0) + args.costs.stakeUsd);
    if (w.open) { openAtEnd++; busy.set(c.pair, Infinity); continue; }
    if (w.fallback) makerExitFallbacks++;
    trades.push(w.trade!);
    busy.set(c.pair, w.trade!.closedAt + cooldown);
  }
  trades.sort((a, b) => a.closedAt - b.closedAt);
  return { trades, candidates: args.candidates.length, missedEntries, makerExitFallbacks, skippedMinimum, skippedDailyCap, skippedBusy, skippedNoAtr, openAtEnd };
}

/* --------------------------------------------------------------- features */

/** Wilder ATR(period) of candles, as % of each close (null in warm-up). */
export function atrPctSeries(c: readonly Candle[], period = 14): (number | null)[] {
  const out: (number | null)[] = new Array(c.length).fill(null);
  if (c.length <= period) return out;
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += trueRange(c, i);
  let atr = sum / period;
  out[period] = (atr / c[period]!.c) * 100;
  for (let i = period + 1; i < c.length; i++) {
    atr = (atr * (period - 1) + trueRange(c, i)) / period;
    out[i] = (atr / c[i]!.c) * 100;
  }
  return out;
}
function trueRange(c: readonly Candle[], i: number): number {
  const b = c[i]!, p = c[i - 1]!.c;
  return Math.max(b.h - b.l, Math.abs(b.h - p), Math.abs(b.l - p));
}

/**
 * Attaches the limit price (signal-bar close) and ATR % to decisions made at
 * the close of bars of `signal` (decision time = bar open + barMs).
 */
export function withSignalFeatures(pair: string, decisions: readonly number[], signal: readonly Candle[], barMs: number): SweepCandidate[] {
  const atr = atrPctSeries(signal, 14);
  const idx = new Map<number, number>();
  signal.forEach((b, i) => idx.set(b.t + barMs, i));
  const out: SweepCandidate[] = [];
  for (const t of decisions) {
    const i = idx.get(t);
    if (i === undefined) continue;
    out.push({ pair, t, limit: signal[i]!.c, atrPct: atr[i] ?? null });
  }
  return out;
}

/* ----------------------------------------------------------- walk-forward */

export const TRAIN_MONTHS = 12;
export const TEST_MONTHS = 3;

export const monthIndex = (ms: number, baseYear: number) => { const d = new Date(ms); return (d.getUTCFullYear() - baseYear) * 12 + d.getUTCMonth(); };
export const monthStartMs = (m: number, baseYear: number) => Date.UTC(baseYear + Math.floor(m / 12), m % 12, 1);

export interface MonthBook {
  readonly pnl: Float64Array;
  readonly n: Int32Array;
}

export function monthBook(trades: readonly { openedAt: number; pnlUsd: number }[], months: number, baseYear: number): MonthBook {
  const pnl = new Float64Array(months), n = new Int32Array(months);
  for (const t of trades) {
    const m = monthIndex(t.openedAt, baseYear);
    if (m < 0 || m >= months) continue;
    pnl[m]! += t.pnlUsd;
    n[m]!++;
  }
  return { pnl, n };
}

/** Test windows: [12, 15), [15, 18), ... up to `months` (the last may be partial). */
export function testWindows(months: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (let s = TRAIN_MONTHS; s < months; s += TEST_MONTHS) out.push({ from: s, to: Math.min(s + TEST_MONTHS, months) });
  return out;
}

/**
 * Train-only choice: the configuration with the highest net P&L over the
 * train months among those with at least `minTrades` train trades. Ties go to
 * the higher profit-to-trade ratio, then the earlier key. Null if none qualify.
 */
export function pickOnTrain(books: readonly { key: string; book: MonthBook }[], from: number, to: number, minTrades = 20): { key: string; trainNet: number; trainTrades: number } | null {
  let best: { key: string; trainNet: number; trainTrades: number } | null = null;
  for (const { key, book } of books) {
    let net = 0, n = 0;
    for (let m = Math.max(0, from); m < to; m++) { net += book.pnl[m]!; n += book.n[m]!; }
    if (n < minTrades) continue;
    if (!best || net > best.trainNet + 1e-12 || (Math.abs(net - best.trainNet) <= 1e-12 && net / n > best.trainNet / best.trainTrades)) best = { key, trainNet: net, trainTrades: n };
  }
  return best;
}

export function walkForwardPicks(books: readonly { key: string; book: MonthBook }[], months: number, minTrades = 20): { from: number; to: number; pick: string | null; trainNet: number | null; trainTrades: number }[] {
  return testWindows(months).map((w) => {
    const p = pickOnTrain(books, w.from - TRAIN_MONTHS, w.from, minTrades);
    return { from: w.from, to: w.to, pick: p?.key ?? null, trainNet: p?.trainNet ?? null, trainTrades: p?.trainTrades ?? 0 };
  });
}

/* ------------------------------------------------------------- the gate */

export const PROFIT_GATE = {
  minProfitFactor: 1.2,
  minTrades: 100,
  minPositiveWindowShare: 0.6,
  maxLossChance90: 0.4,
  maxDrawdownShareOfAccount: 0.085,
} as const;

export interface GateInput {
  readonly netPnlUsd: number;
  readonly profitFactor: number | null;
  readonly trades: number;
  readonly positiveWindows: number;
  readonly windows: number;
  readonly pLoss90: number | null;
  readonly maxDrawdownUsd: number;
}

export interface GateResult {
  readonly pass: boolean;
  /** Every failed condition, in the founder's words. */
  readonly reasons: string[];
  readonly failed: number;
  /** Account size at which the drawdown would be 8.5%, USD. */
  readonly fitsAccountUsd: number | null;
  /** Stake at which the drawdown would fit the given account, USD (drawdown scales with stake). */
  readonly fitsStakeUsd: number | null;
}

const money = (v: number) => `$${v.toFixed(2)}`;

export function profitabilityGate(m: GateInput, accountUsd: number | null, stakeUsd: number, minStakeUsd: number | null = null): GateResult {
  const reasons: string[] = [];
  if (!(m.netPnlUsd > 0)) reasons.push(`out-of-sample net ${money(m.netPnlUsd)} is not above $0`);
  if (m.profitFactor === null || m.profitFactor < PROFIT_GATE.minProfitFactor) reasons.push(`profit factor ${m.profitFactor === null ? "n/a" : m.profitFactor.toFixed(2)} is below 1.2`);
  if (m.trades < PROFIT_GATE.minTrades) reasons.push(`${m.trades} out-of-sample trades, fewer than 100`);
  const share = m.windows > 0 ? m.positiveWindows / m.windows : 0;
  if (share < PROFIT_GATE.minPositiveWindowShare) reasons.push(`positive in ${m.positiveWindows} of ${m.windows} test windows (${Math.round(share * 100)}%), below 60%`);
  if (m.pLoss90 === null) reasons.push("90-day loss chance unknown (too few trades)");
  else if (m.pLoss90 >= PROFIT_GATE.maxLossChance90) reasons.push(`90-day loss chance ${Math.round(m.pLoss90 * 100)}%, not below 40%`);
  const limit = accountUsd === null ? null : accountUsd * PROFIT_GATE.maxDrawdownShareOfAccount;
  const fitsAccountUsd = m.maxDrawdownUsd > 0 ? Math.round((m.maxDrawdownUsd / PROFIT_GATE.maxDrawdownShareOfAccount) * 100) / 100 : 0;
  const fitsStakeUsd = limit === null ? null : m.maxDrawdownUsd > 0 ? Math.round(((stakeUsd * limit) / m.maxDrawdownUsd) * 100) / 100 : stakeUsd;
  if (limit === null) reasons.push("account value unknown, drawdown limit cannot be checked");
  else if (m.maxDrawdownUsd > limit + 1e-9) reasons.push(`max drawdown ${money(m.maxDrawdownUsd)} exceeds 8.5% of the account (${money(limit)}); fits a ${money(fitsAccountUsd)} account, or a ${money(fitsStakeUsd!)} stake${minStakeUsd !== null && fitsStakeUsd! < minStakeUsd ? ` (below Kraken's ${money(minStakeUsd)} minimum, so only a larger account fits)` : ""}`);
  return { pass: reasons.length === 0, reasons, failed: reasons.length, fitsAccountUsd, fitsStakeUsd };
}

/* ------------------------------------------------- multiple-testing checks */

/** Probability of backtest overfitting by CSCV (Bailey et al.) on a configs x periods P&L matrix split into `blocks`. */
export function pbo(matrix: readonly Float64Array[], blocks = 12): { pbo: number | null; combinations: number } {
  const N = matrix.length;
  if (N < 2) return { pbo: null, combinations: 0 };
  const T = matrix[0]!.length;
  const S = Math.min(blocks, T - (T % 2));
  if (S < 2) return { pbo: null, combinations: 0 };
  const edges = Array.from({ length: S + 1 }, (_, i) => Math.round((i * T) / S));
  const sums = matrix.map((row) => Array.from({ length: S }, (_, s) => { let x = 0; for (let t = edges[s]!; t < edges[s + 1]!; t++) x += row[t]!; return x; }));
  const half = S / 2;
  let combos = 0, overfit = 0;
  const choose = (start: number, picked: number[]) => {
    if (picked.length === half) {
      combos++;
      const inSet = new Set(picked);
      let best = -1, bestIs = -Infinity;
      const oos = new Float64Array(N);
      for (let n = 0; n < N; n++) {
        let is = 0, os = 0;
        for (let s = 0; s < S; s++) { if (inSet.has(s)) is += sums[n]![s]!; else os += sums[n]![s]!; }
        oos[n] = os;
        if (is > bestIs) { bestIs = is; best = n; }
      }
      let below = 0;
      for (let n = 0; n < N; n++) if (oos[n]! < oos[best]!) below++;
      const omega = (below + 1) / (N + 1);
      if (Math.log(omega / (1 - omega)) <= 0) overfit++;
      return;
    }
    for (let s = start; s <= S - (half - picked.length); s++) { picked.push(s); choose(s + 1, picked); picked.pop(); }
  };
  choose(0, []);
  return { pbo: combos ? overfit / combos : null, combinations: combos };
}

/** Inverse standard normal CDF (Acklam). */
export function normInv(p: number): number {
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1); }
  if (p > 1 - pl) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1); }
  const q = p - 0.5, r = q * q;
  return ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) / (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
}
export function normCdf(x: number): number {
  // Abramowitz-Stegun 7.1.26 via erf.
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Per-period Sharpe (mean / sd), skew and kurtosis of a series. */
export function moments(x: readonly number[]): { sr: number | null; skew: number; kurt: number; n: number } {
  const n = x.length;
  if (n < 3) return { sr: null, skew: 0, kurt: 3, n };
  const mean = x.reduce((a, v) => a + v, 0) / n;
  let m2 = 0, m3 = 0, m4 = 0;
  for (const v of x) { const d = v - mean; m2 += d * d; m3 += d * d * d; m4 += d * d * d * d; }
  m2 /= n; m3 /= n; m4 /= n;
  if (m2 <= 0) return { sr: null, skew: 0, kurt: 3, n };
  return { sr: mean / Math.sqrt(m2), skew: m3 / m2 ** 1.5, kurt: m4 / (m2 * m2), n };
}

/**
 * Deflated Sharpe ratio (Bailey & Lopez de Prado): the chance the best
 * configuration's Sharpe beats the maximum expected from `trials` unskilled
 * tries with the observed spread of Sharpe across trials.
 */
export function deflatedSharpe(best: readonly number[], trialSharpes: readonly number[], trials: number): { dsr: number | null; sr: number | null; sr0: number | null } {
  const m = moments(best);
  const srs = trialSharpes.filter((v) => Number.isFinite(v));
  if (m.sr === null || srs.length < 2 || trials < 2) return { dsr: null, sr: m.sr, sr0: null };
  const mu = srs.reduce((a, v) => a + v, 0) / srs.length;
  const v = srs.reduce((a, s) => a + (s - mu) ** 2, 0) / (srs.length - 1);
  const g = 0.5772156649;
  const sr0 = Math.sqrt(v) * ((1 - g) * normInv(1 - 1 / trials) + g * normInv(1 - 1 / (trials * Math.E)));
  const denom = Math.sqrt(Math.max(1e-12, 1 - m.skew * m.sr + ((m.kurt - 1) / 4) * m.sr * m.sr));
  return { dsr: normCdf(((m.sr - sr0) * Math.sqrt(m.n - 1)) / denom), sr: m.sr, sr0 };
}

/* --------------------------------------------- what the live desk can run */

/**
 * Whether a swept configuration can be expressed by today's live strategy
 * fields. Anything listed in `missing` has no live implementation, so it can
 * only ever be paper.
 */
export function liveSupport(strategy: "reentry" | "pullback" | "hedge", timeframeMinutes: number, cfg: SweepConfig): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  if (cfg.order !== "taker") missing.push("maker orders with cancel-after-N-bars");
  if (cfg.stop.kind === "atr") missing.push("ATR-based fixed stop");
  if (cfg.trail.kind === "atr") missing.push("ATR-based trailing stop");
  if (cfg.trail.kind === "after_1r") missing.push("trail only after +1R");
  if (cfg.tpPct === null && strategy !== "reentry") missing.push("no take-profit");
  if (strategy === "reentry" && ![15, 60, 240].includes(timeframeMinutes)) missing.push(`${timeframeMinutes}-minute Re-entry candles`);
  if (strategy === "pullback" && ![1, 5, 15].includes(timeframeMinutes)) missing.push(`${timeframeMinutes}-minute Pullback candles`);
  if (strategy === "hedge" && timeframeMinutes !== 1) missing.push("Hedge Point on bars other than 1 minute");
  if (strategy !== "reentry") missing.push("fixed stop/target overrides on this strategy kind");
  return { ok: missing.length === 0, missing };
}
