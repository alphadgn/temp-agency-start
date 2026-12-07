import { ema, emaSeries, sessionVwap, sma, type Candle } from "./indicators";
import { atrWilder, type FlowBar } from "./order-flow";
import type { SignalReading } from "./signals";
import { marketOverlays } from "./market-overlays";

/** Optional entry filters share the closed-candle overlay calculations; they never create an entry. */
export function overlaySignal(id: "fibonacci_distance_pct" | "ichimoku_cloud_position", candles: readonly Candle[]): number | null {
  const overlays = marketOverlays(candles.map(c => ({ high: c.h, low: c.l, close: c.c, volume: c.v })));
  if (id === "ichimoku_cloud_position") {
    const position = overlays.ichimoku?.position;
    return position === undefined ? null : position === "above" ? 1 : position === "below" ? -1 : 0;
  }
  const price = candles.at(-1)?.c;
  if (!overlays.fibonacci || price === undefined || price <= 0) return null;
  return Math.min(...overlays.fibonacci.levels.map(l => Math.abs(price - l.price) / price * 100));
}

/**
 * Pure calculations for the optional signals, from the formulas in the
 * trading glossary's "Signals the app could compute today" table. Each
 * function returns null when its inputs cannot support a value: the caller
 * then reports "unavailable", never a number.
 */

const sum = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);
const notional = (b: FlowBar) => (b.buyNotional ?? 0) + (b.sellNotional ?? 0);
const hasFlow = (b: FlowBar) => b.buyNotional !== undefined && b.sellNotional !== undefined;

/** F = (sum buy - sum sell) / (sum buy + sum sell) over the last n bars with aggressor data. */
export function flowImbalanceF(bars: readonly FlowBar[], n = 15): number | null {
  const xs = bars.filter(hasFlow).slice(-n);
  const b = sum(xs.map((x) => x.buyNotional!));
  const s = sum(xs.map((x) => x.sellNotional!));
  return xs.length === 0 || b + s <= 0 ? null : (b - s) / (b + s);
}

/** CVD from the 00:00 UTC anchor: sum of (buy - sell) notional. */
export function cvdSinceUtcDay(bars: readonly FlowBar[]): number | null {
  const last = bars.at(-1);
  if (!last) return null;
  const d = new Date(last.t);
  const anchor = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const xs = bars.filter((b) => b.t >= anchor && hasFlow(b));
  return xs.length === 0 ? null : sum(xs.map((b) => b.buyNotional! - b.sellNotional!));
}

/**
 * CVD divergence over the last `n` bars split in two halves: price makes a
 * higher high while CVD makes a lower high = -1 (bearish); price lower low
 * while CVD higher low = +1 (bullish); otherwise 0.
 */
export function cvdDivergence(bars: readonly FlowBar[], n = 120): number | null {
  const xs = bars.filter(hasFlow).slice(-n);
  if (xs.length < 20) return null;
  let run = 0;
  const cvd = xs.map((b) => (run += b.buyNotional! - b.sellNotional!));
  const half = Math.floor(xs.length / 2);
  const max = (a: readonly number[]) => Math.max(...a);
  const min = (a: readonly number[]) => Math.min(...a);
  const h1 = xs.slice(0, half).map((b) => b.h);
  const h2 = xs.slice(half).map((b) => b.h);
  const l1 = xs.slice(0, half).map((b) => b.l);
  const l2 = xs.slice(half).map((b) => b.l);
  const c1 = cvd.slice(0, half);
  const c2 = cvd.slice(half);
  if (max(h2) > max(h1) && max(c2) < max(c1)) return -1;
  if (min(l2) < min(l1) && min(c2) > min(c1)) return 1;
  return 0;
}

/** Share of notional from trades above the page's p95 trade size, last n bars. */
export function largePrintShare(bars: readonly FlowBar[], n = 60): number | null {
  const xs = bars.filter((b) => hasFlow(b) && b.largeNotional !== undefined).slice(-n);
  const total = sum(xs.map(notional));
  return xs.length === 0 || total <= 0 ? null : sum(xs.map((b) => b.largeNotional ?? 0)) / total;
}

/** RVOL = volume of the last completed candle / SMA50 of the 50 before it. */
export function rvol(candles: readonly Candle[], period = 50): number | null {
  if (candles.length < period + 1) return null;
  const last = candles.at(-1)!.v;
  const avg = sma(candles.slice(-period - 1, -1).map((c) => c.v), period);
  return avg === null || avg <= 0 ? null : last / avg;
}

/** (close - session VWAP from 00:00 UTC) / ATR14. */
export function vwapDistanceAtr(candles: readonly Candle[]): number | null {
  const vwap = sessionVwap(candles, "utc_day");
  const atr = atrWilder(candles, 14);
  const c = candles.at(-1)?.c;
  return vwap === null || atr === null || atr <= 0 || c === undefined ? null : (c - vwap) / atr;
}

function stdev(xs: readonly number[]): number {
  const m = sum(xs) / xs.length;
  return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / xs.length);
}

/** Bollinger z = (C - SMA20) / sigma20. */
export function bollingerZ(closes: readonly number[], period = 20): number | null {
  if (closes.length < period) return null;
  const w = closes.slice(-period);
  const sd = stdev(w);
  return sd <= 0 ? null : (closes.at(-1)! - sum(w) / period) / sd;
}

/** Squeeze: band width below the 20th percentile of the last 120 widths. 1 = squeeze, 0 = not. */
export function bollingerSqueeze(closes: readonly number[], period = 20, lookback = 120): number | null {
  if (closes.length < period + lookback) return null;
  const widths: number[] = [];
  for (let i = closes.length - lookback; i < closes.length; i++) {
    const w = closes.slice(i - period + 1, i + 1);
    const m = sum(w) / period;
    widths.push(m > 0 ? (4 * stdev(w)) / m : 0);
  }
  const now = widths.at(-1)!;
  const sorted = [...widths].sort((a, b) => a - b);
  return now < sorted[Math.floor(0.2 * sorted.length)]! ? 1 : 0;
}

/** MACD histogram = (EMA12 - EMA26) - EMA9 of that line, as % of price. */
export function macdHistPct(closes: readonly number[]): number | null {
  if (closes.length < 26 + 9) return null;
  const e12 = emaSeries(closes, 12);
  const e26 = emaSeries(closes, 26);
  const line = closes.map((_, i) => (e12[i] !== null && e26[i] !== null ? e12[i]! - e26[i]! : null)).filter((x): x is number => x !== null);
  const signal = ema(line, 9);
  const c = closes.at(-1)!;
  return signal === null || c <= 0 ? null : ((line.at(-1)! - signal) / c) * 100;
}

/** Percentile (0-100) of the current 24h realised vol among the rolling 24h vols of the last 90 days of hourly closes. */
export function realisedVolPercentile(closes: readonly number[]): number | null {
  const need = 24 + 90 * 24;
  if (closes.length < need) return null;
  const lr = closes.slice(-need).map((c, i, a) => (i === 0 ? 0 : Math.log(c / a[i - 1]!))).slice(1);
  const vols: number[] = [];
  for (let i = 24; i <= lr.length; i += 6) vols.push(stdev(lr.slice(i - 24, i)));
  const now = stdev(lr.slice(-24));
  return (vols.filter((v) => v <= now).length / vols.length) * 100;
}

/** 30-day z-score of the latest funding rate. */
export function fundingZ(rates: readonly number[]): number | null {
  if (rates.length < 48) return null;
  const xs = rates.slice(-720);
  const sd = stdev(xs);
  return sd <= 0 ? null : (xs.at(-1)! - sum(xs) / xs.length) / sd;
}

/** 1 new longs, 2 short covering, 3 new shorts, 4 long liquidation: sign(dPrice) x sign(dOI). */
export function oiQuadrant(dPrice: number, dOi: number): 1 | 2 | 3 | 4 | null {
  if (dPrice === 0 || dOi === 0) return null;
  if (dPrice > 0) return dOi > 0 ? 1 : 2;
  return dOi > 0 ? 3 : 4;
}
export const QUADRANT_NAME = { 1: "new longs", 2: "short covering", 3: "new shorts", 4: "long liquidation" } as const;

/** Liquidation-cascade proxy before the spread leg: OI down more than 5% in 15 minutes and a 15-minute move larger than 3 ATR (15m). The spread leg is `cascadeWithSpread`. */
export function liquidationProxy(oiThen: number, oiNow: number, ret15mAbs: number, atr15m: number): number | null {
  if (!(oiThen > 0) || !(atr15m > 0)) return null;
  return (oiNow - oiThen) / oiThen < -0.05 && ret15mAbs > 3 * atr15m ? 1 : 0;
}

/** Max pain: the expiry price that minimises what option holders are owed. */
export function maxPain(options: readonly { strike: number; type: "call" | "put"; oi: number }[]): number | null {
  const strikes = [...new Set(options.map((o) => o.strike))].sort((a, b) => a - b);
  if (strikes.length === 0) return null;
  let best: { s: number; pain: number } | null = null;
  for (const s of strikes) {
    let pain = 0;
    for (const o of options) pain += o.oi * (o.type === "call" ? Math.max(s - o.strike, 0) : Math.max(o.strike - s, 0));
    if (!best || pain < best.pain) best = { s, pain };
  }
  return best!.s;
}

/** Put/call open-interest ratio. */
export function putCallRatio(options: readonly { type: "call" | "put"; oi: number }[]): number | null {
  const c = sum(options.filter((o) => o.type === "call").map((o) => o.oi));
  const p = sum(options.filter((o) => o.type === "put").map((o) => o.oi));
  return c > 0 ? p / c : null;
}

/**
 * Wash/pump guard (entry blocker): RVOL above 10 with the price barely moving
 * (under 0.2 ATR), or a move larger than 5 ATR while the book within 1% is thin.
 */
export function washPumpFlag(args: { rvol: number | null; movePrice: number | null; atr: number | null; depthUsd: number | null; thinDepthUsd: number }): number | null {
  const { rvol: rv, movePrice, atr, depthUsd, thinDepthUsd } = args;
  if (rv === null || movePrice === null || atr === null || atr <= 0) return null;
  if (rv > 10 && Math.abs(movePrice) < 0.2 * atr) return 1;
  if (Math.abs(movePrice) > 5 * atr) return depthUsd === null ? null : depthUsd < thinDepthUsd ? 1 : 0;
  return 0;
}

export const reading = (value: number | null, at: number | null, source: string, extra: Partial<SignalReading> = {}): SignalReading =>
  value === null || !Number.isFinite(value) ? { value: null, at: null, source, ...extra } : { value, at, source, ...extra };
