/**
 * The probability engine: walk-forward testing, block-bootstrap Monte Carlo,
 * historical analogues (kNN) and regime splits. A plain statistical model,
 * not a forecast and never a guarantee: every result carries its sample size.
 * Pure and seeded, so the same inputs always give the same numbers.
 */

export interface TradeLike {
  readonly pair: string;
  readonly openedAt: number;
  readonly closedAt: number;
  readonly pnlUsd: number;
  readonly entry?: number;
}

export interface Candle {
  readonly t: number;
  readonly o: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
  /** Base volume, when the source has it. */
  readonly v?: number;
}

export interface TradeStats {
  readonly trades: number;
  readonly winRate: number | null;
  readonly expectancyUsd: number | null;
  readonly profitFactor: number | null;
  readonly netPnlUsd: number;
  readonly maxDrawdownUsd: number;
}

const DAY_MS = 86_400_000;
const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10_000) / 10_000;

/** Seeded PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function tradeStats(trades: readonly TradeLike[]): TradeStats {
  const sorted = [...trades].sort((a, b) => a.closedAt - b.closedAt);
  let eq = 0, peak = 0, dd = 0, gw = 0, gl = 0, wins = 0;
  for (const t of sorted) {
    eq += t.pnlUsd;
    peak = Math.max(peak, eq);
    dd = Math.max(dd, peak - eq);
    if (t.pnlUsd > 0) { wins++; gw += t.pnlUsd; } else gl += -t.pnlUsd;
  }
  const n = sorted.length;
  return {
    trades: n,
    winRate: n ? r4(wins / n) : null,
    expectancyUsd: n ? r4(eq / n) : null,
    profitFactor: gl > 0 ? r2(gw / gl) : gw > 0 ? null : null,
    netPnlUsd: r2(eq),
    maxDrawdownUsd: r2(dd),
  };
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (i - lo);
}

/* ------------------------------------------------------------ walk-forward */

export interface WalkForwardWindow {
  readonly trainFrom: number;
  readonly testFrom: number;
  readonly testTo: number;
  readonly chosen: string | null;
  readonly trainTrades: number;
  readonly testTrades: number;
}

export interface WalkForwardResult {
  readonly inSample: TradeStats;
  readonly outOfSample: TradeStats;
  readonly windows: readonly WalkForwardWindow[];
  readonly trainDays: number;
  readonly testDays: number;
  readonly variants: readonly string[];
}

/**
 * Rolling train/test windows. In each window the variant with the best
 * training expectancy (at least `minTrain` trades) is chosen, then judged
 * only on the following test window it never saw. Out-of-sample trades are
 * the concatenation of those test windows.
 */
export function walkForward(
  variants: Readonly<Record<string, readonly TradeLike[]>>,
  opts: { trainDays: number; testDays: number; fromMs: number; toMs: number; minTrain?: number },
): WalkForwardResult {
  const names = Object.keys(variants);
  const minTrain = opts.minTrain ?? 5;
  const windows: WalkForwardWindow[] = [];
  const ins: TradeLike[] = [];
  const oos: TradeLike[] = [];
  const train = opts.trainDays * DAY_MS;
  const test = opts.testDays * DAY_MS;
  for (let start = opts.fromMs; start + train + test <= opts.toMs + test; start += test) {
    const testFrom = start + train;
    const testTo = Math.min(testFrom + test, opts.toMs);
    if (testFrom >= opts.toMs) break;
    let best: string | null = null;
    let bestE = -Infinity;
    let bestTrain: TradeLike[] = [];
    for (const n of names) {
      const tr = variants[n]!.filter((t) => t.openedAt >= start && t.closedAt < testFrom);
      if (tr.length < minTrain) continue;
      const e = tr.reduce((s, t) => s + t.pnlUsd, 0) / tr.length;
      if (e > bestE) { bestE = e; best = n; bestTrain = tr; }
    }
    const te = best === null ? [] : variants[best]!.filter((t) => t.openedAt >= testFrom && t.openedAt < testTo);
    ins.push(...bestTrain);
    oos.push(...te);
    windows.push({ trainFrom: start, testFrom, testTo, chosen: best, trainTrades: bestTrain.length, testTrades: te.length });
  }
  return { inSample: tradeStats(ins), outOfSample: tradeStats(oos), windows, trainDays: opts.trainDays, testDays: opts.testDays, variants: names };
}

/* ------------------------------------------------------------ Monte Carlo */

export interface MonteCarloResult {
  readonly resamples: number;
  readonly sampleTrades: number;
  readonly blockSize: number;
  readonly tradesPerDay: number;
  readonly startEquityUsd: number;
  readonly floorUsd: number;
  /** Percentile equity curves over the 90-day horizon, one point per simulated day. */
  readonly curves: { readonly day: number; readonly p5: number; readonly p50: number; readonly p95: number }[];
  readonly pLoss30: number | null;
  readonly pLoss90: number | null;
  readonly pFloor90: number | null;
  readonly maxDrawdown: { readonly p5: number; readonly p50: number; readonly p95: number } | null;
  /** Bootstrap of price returns over the same horizon: the market itself, not the strategy. */
  readonly priceReturn90: { readonly p5: number; readonly p50: number; readonly p95: number; readonly pDown: number; readonly bars: number } | null;
}

/**
 * Moving-block bootstrap of the trade sequence (blocks keep streaks and
 * clustering), sized to the historical trade rate, plus a block bootstrap of
 * daily log returns. `resamples` defaults to 5,000.
 */
export function monteCarlo(
  trades: readonly TradeLike[],
  opts: { startEquityUsd: number; floorUsd: number; resamples?: number; seed?: number; dailyCloses?: readonly number[] },
): MonteCarloResult {
  const R = opts.resamples ?? 5000;
  const rand = rng(opts.seed ?? 42);
  const sorted = [...trades].sort((a, b) => a.closedAt - b.closedAt);
  const pnl = sorted.map((t) => t.pnlUsd);
  const n = pnl.length;
  const spanDays = n > 1 ? Math.max(1, (sorted[n - 1]!.closedAt - sorted[0]!.openedAt) / DAY_MS) : 0;
  const perDay = n > 1 ? n / spanDays : 0;
  const block = Math.max(1, Math.round(Math.sqrt(n)));
  const priceReturn90 = priceBootstrap(opts.dailyCloses ?? [], 90, R, rand);
  if (n < 10 || perDay <= 0) {
    return { resamples: R, sampleTrades: n, blockSize: block, tradesPerDay: r4(perDay), startEquityUsd: opts.startEquityUsd, floorUsd: opts.floorUsd, curves: [], pLoss30: null, pLoss90: null, pFloor90: null, maxDrawdown: null, priceReturn90 };
  }
  const steps90 = Math.max(1, Math.round(perDay * 90));
  const steps30 = Math.max(1, Math.round(perDay * 30));
  const days = 90;
  const byDay: number[][] = Array.from({ length: days + 1 }, () => []);
  let loss30 = 0, loss90 = 0, floorHits = 0;
  const dds: number[] = [];
  const marks = Array.from({ length: days + 1 }, (_, d) => Math.round((d / days) * steps90));
  for (let r = 0; r < R; r++) {
    let eq = opts.startEquityUsd, peak = eq, dd = 0, hit = false, eq30 = eq;
    let k = 0;
    let nextDay = 1;
    byDay[0]!.push(eq);
    while (k < steps90) {
      const s = Math.floor(rand() * Math.max(1, n - block + 1));
      for (let j = 0; j < block && k < steps90; j++) {
        eq += pnl[Math.min(n - 1, s + j)]!;
        k++;
        peak = Math.max(peak, eq);
        dd = Math.max(dd, peak - eq);
        if (eq < opts.floorUsd) hit = true;
        if (k === steps30) eq30 = eq;
        while (nextDay <= days && marks[nextDay]! <= k) { byDay[nextDay]!.push(eq); nextDay++; }
      }
    }
    if (steps30 >= steps90) eq30 = eq;
    if (eq30 < opts.startEquityUsd) loss30++;
    if (eq < opts.startEquityUsd) loss90++;
    if (hit) floorHits++;
    dds.push(dd);
  }
  const curves = [] as { day: number; p5: number; p50: number; p95: number }[];
  for (let d = 0; d <= days; d += 3) {
    const xs = byDay[d]!.slice().sort((a, b) => a - b);
    if (xs.length === 0) continue;
    curves.push({ day: d, p5: r2(quantile(xs, 0.05)), p50: r2(quantile(xs, 0.5)), p95: r2(quantile(xs, 0.95)) });
  }
  dds.sort((a, b) => a - b);
  return {
    resamples: R, sampleTrades: n, blockSize: block, tradesPerDay: r4(perDay), startEquityUsd: opts.startEquityUsd, floorUsd: opts.floorUsd,
    curves, pLoss30: r4(loss30 / R), pLoss90: r4(loss90 / R), pFloor90: r4(floorHits / R),
    maxDrawdown: { p5: r2(quantile(dds, 0.05)), p50: r2(quantile(dds, 0.5)), p95: r2(quantile(dds, 0.95)) },
    priceReturn90,
  };
}

function priceBootstrap(closes: readonly number[], horizon: number, R: number, rand: () => number) {
  const rets: number[] = [];
  for (let i = 1; i < closes.length; i++) if (closes[i - 1]! > 0 && closes[i]! > 0) rets.push(Math.log(closes[i]! / closes[i - 1]!));
  if (rets.length < horizon * 2) return null;
  const block = Math.max(1, Math.round(Math.sqrt(horizon)));
  const outs: number[] = [];
  let down = 0;
  for (let r = 0; r < R; r++) {
    let s = 0;
    for (let k = 0; k < horizon; ) {
      const st = Math.floor(rand() * (rets.length - block + 1));
      for (let j = 0; j < block && k < horizon; j++, k++) s += rets[st + j]!;
    }
    const ret = Math.exp(s) - 1;
    outs.push(ret);
    if (ret < 0) down++;
  }
  outs.sort((a, b) => a - b);
  return { p5: r4(quantile(outs, 0.05)), p50: r4(quantile(outs, 0.5)), p95: r4(quantile(outs, 0.95)), pDown: r4(down / R), bars: rets.length };
}

/* ------------------------------------------------------------ analogues */

export interface AnalogueResult {
  readonly k: number;
  readonly window: number;
  readonly horizonBars: number;
  readonly candidates: number;
  readonly tp: number;
  readonly sl: number;
  readonly timeout: number;
  /** P(take-profit before stop-loss) over the k neighbours; timeouts count as not-TP. */
  readonly pTpFirst: number | null;
  /** Wilson 95% interval for pTpFirst. */
  readonly pCi: readonly [number, number] | null;
  /** Mean outcome in R (stop distance = 1R) and its 95% interval. */
  readonly expectedR: number | null;
  readonly rCi: readonly [number, number] | null;
  /** Share of neighbours whose close was higher after the horizon. */
  readonly pUp: number | null;
  readonly asOf: number | null;
}

function wilson(x: number, n: number): [number, number] {
  if (n === 0) return [0, 1];
  const z = 1.96, p = x / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [r4(Math.max(0, c - h)), r4(Math.min(1, c + h))];
}

function rsiAt(closes: readonly number[], i: number, period = 14): number | null {
  if (i < period) return null;
  let g = 0, l = 0;
  for (let k = i - period + 1; k <= i; k++) {
    const d = closes[k]! - closes[k - 1]!;
    if (d > 0) g += d; else l -= d;
  }
  if (g + l === 0) return 50;
  return 100 - 100 / (1 + g / Math.max(l, 1e-12));
}

/**
 * The k most similar past windows to the latest one: z-scored log returns of
 * the last `window` bars plus RSI(14) and the distance from the 24-bar mean.
 * A candidate must end at least `horizonBars` before the latest bar, so its
 * outcome was known (no look-ahead). Each neighbour then replays the
 * strategy's real stop and target from its close: target first = TP, stop
 * first = SL (the stop wins a bar that touches both), neither = timeout.
 */
export function analogues(
  candles: readonly Candle[],
  opts: { window?: number; k?: number; horizonBars: number; stopPct: number; targetPct: number; side?: "long" | "short"; maxCandidates?: number },
): AnalogueResult {
  const W = opts.window ?? 48;
  const K = opts.k ?? 20;
  const H = Math.max(1, opts.horizonBars);
  const side = opts.side ?? "long";
  const n = candles.length;
  const empty: AnalogueResult = { k: 0, window: W, horizonBars: H, candidates: 0, tp: 0, sl: 0, timeout: 0, pTpFirst: null, pCi: null, expectedR: null, rCi: null, pUp: null, asOf: candles.at(-1)?.t ?? null };
  if (n < W + H + K + 30 || !(opts.stopPct > 0) || !(opts.targetPct > 0)) return empty;
  const closes = candles.map((c) => c.c);
  const lr = closes.map((c, i) => (i === 0 || !(closes[i - 1]! > 0) || !(c > 0) ? 0 : Math.log(c / closes[i - 1]!)));
  const feat = (end: number): number[] | null => {
    if (end < W + 24) return null;
    const xs = lr.slice(end - W + 1, end + 1);
    const m = xs.reduce((s, x) => s + x, 0) / W;
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / W) || 1e-9;
    const z = xs.map((x) => (x - m) / sd);
    const rsi = rsiAt(closes, end);
    let sma = 0;
    for (let k = end - 23; k <= end; k++) sma += closes[k]!;
    sma /= 24;
    // Indicator snapshot, scaled to a few units like the z-scores.
    z.push(((rsi ?? 50) - 50) / 10, ((closes[end]! - sma) / sma) * 100 / 2);
    return z;
  };
  const q = feat(n - 1);
  if (!q) return empty;
  const lastEnd = n - 1 - H;
  const start = Math.max(W + 24, lastEnd - (opts.maxCandidates ?? 200_000));
  const best: { d: number; i: number }[] = [];
  for (let i = start; i <= lastEnd; i++) {
    const f = feat(i);
    if (!f) continue;
    let d = 0;
    for (let j = 0; j < f.length; j++) d += (f[j]! - q[j]!) ** 2;
    if (best.length < K) { best.push({ d, i }); best.sort((a, b) => a.d - b.d); }
    else if (d < best[K - 1]!.d) { best[K - 1] = { d, i }; best.sort((a, b) => a.d - b.d); }
  }
  let tp = 0, sl = 0, to = 0, up = 0;
  const rs: number[] = [];
  const rr = opts.targetPct / opts.stopPct;
  for (const { i } of best) {
    const e = closes[i]!;
    const stop = side === "long" ? e * (1 - opts.stopPct / 100) : e * (1 + opts.stopPct / 100);
    const target = side === "long" ? e * (1 + opts.targetPct / 100) : e * (1 - opts.targetPct / 100);
    let out: "tp" | "sl" | null = null;
    for (let j = i + 1; j <= i + H; j++) {
      const c = candles[j]!;
      const hitStop = side === "long" ? c.l <= stop : c.h >= stop;
      const hitTarget = side === "long" ? c.h >= target : c.l <= target;
      if (hitStop) { out = "sl"; break; }
      if (hitTarget) { out = "tp"; break; }
    }
    const fin = closes[i + H]!;
    if (fin > e) up++;
    if (out === "tp") { tp++; rs.push(rr); }
    else if (out === "sl") { sl++; rs.push(-1); }
    else { to++; rs.push(((side === "long" ? fin - e : e - fin) / e) * 100 / opts.stopPct); }
  }
  const k = best.length;
  const mean = rs.reduce((s, x) => s + x, 0) / k;
  const sd = Math.sqrt(rs.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, k - 1));
  const half = (1.96 * sd) / Math.sqrt(k);
  return {
    k, window: W, horizonBars: H, candidates: lastEnd - start + 1, tp, sl, timeout: to,
    pTpFirst: r4(tp / k), pCi: wilson(tp, k), expectedR: r4(mean), rCi: [r4(mean - half), r4(mean + half)], pUp: r4(up / k), asOf: candles[n - 1]!.t,
  };
}

/* ------------------------------------------------------------ regimes */

export type RegimeBucket = Readonly<Record<string, TradeStats>>;

export interface RegimeSplit {
  readonly volatility: RegimeBucket;
  readonly trend: RegimeBucket;
  readonly gamma: RegimeBucket | null;
}

function ema(xs: readonly number[], n: number): number[] {
  const out: number[] = [];
  const k = 2 / (n + 1);
  let e = xs[0] ?? 0;
  for (const x of xs) { e = (x - e) * k + e; out.push(e); }
  return out;
}

/**
 * Splits trades by the regime at entry, read from the hourly candles of the
 * trade's pair only up to its entry: realized volatility (24 bars) against
 * its own trailing 90-day percentile (low < 20th, high > 80th), trend (EMA20
 * vs EMA50) and, where stored, the dealer-gamma regime.
 */
export function regimeSplit(
  trades: readonly TradeLike[],
  candlesByPair: Readonly<Record<string, readonly Candle[]>>,
  gammaAt?: (pair: string, t: number) => string | null,
): RegimeSplit {
  const vol: Record<string, TradeLike[]> = {};
  const trend: Record<string, TradeLike[]> = {};
  const gam: Record<string, TradeLike[]> = {};
  const prep: Record<string, { t: number[]; rv: number[]; e20: number[]; e50: number[]; c: number[] }> = {};
  for (const [pair, cs] of Object.entries(candlesByPair)) {
    const c = cs.map((x) => x.c);
    const rv: number[] = [];
    for (let i = 0; i < c.length; i++) {
      if (i < 24) { rv.push(NaN); continue; }
      let m = 0;
      const rs: number[] = [];
      for (let k = i - 23; k <= i; k++) rs.push(Math.log(c[k]! / c[k - 1]!));
      m = rs.reduce((s, x) => s + x, 0) / 24;
      rv.push(Math.sqrt(rs.reduce((s, x) => s + (x - m) ** 2, 0) / 23));
    }
    prep[pair] = { t: cs.map((x) => x.t), rv, e20: ema(c, 20), e50: ema(c, 50), c };
  }
  const idxAt = (ts: readonly number[], t: number) => {
    let lo = 0, hi = ts.length - 1, ans = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (ts[mid]! <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    return ans;
  };
  for (const tr of trades) {
    const p = prep[tr.pair];
    if (!p) continue;
    const i = idxAt(p.t, tr.openedAt);
    if (i < 60) continue;
    const look = p.rv.slice(Math.max(24, i - 2160), i + 1).filter(Number.isFinite).sort((a, b) => a - b);
    const cur = p.rv[i]!;
    let pct = 0.5;
    if (look.length > 50 && Number.isFinite(cur)) pct = look.filter((x) => x <= cur).length / look.length;
    const v = pct < 0.2 ? "low volatility" : pct > 0.8 ? "high volatility" : "normal volatility";
    (vol[v] ??= []).push(tr);
    (trend[p.e20[i]! > p.e50[i]! ? "uptrend (EMA20 > EMA50)" : "downtrend (EMA20 ≤ EMA50)"] ??= []).push(tr);
    if (gammaAt) {
      const g = gammaAt(tr.pair, tr.openedAt);
      if (g) (gam[g] ??= []).push(tr);
    }
  }
  const stats = (o: Record<string, TradeLike[]>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, tradeStats(v)]));
  return { volatility: stats(vol), trend: stats(trend), gamma: gammaAt && Object.keys(gam).length ? stats(gam) : null };
}
