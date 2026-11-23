import { BollingerBands, IchimokuCloud } from "technicalindicators";
import type { Bar } from "@/domain/market-conditions";

export interface MarketOverlays {
  readonly source: "Kraken public closed 4h candles";
  readonly bars: number;
  readonly fibonacci: null | { direction: "up" | "down"; start: number; end: number; startBar: number; endBar: number; levels: { ratio: number; price: number }[]; extensions: { ratio: number; price: number }[] };
  readonly bollinger: null | { middle: number; upper: number; lower: number; widthPct: number | null; position: "above" | "below" | "inside"; z: number | null };
  readonly ichimoku: null | { tenkan: number; kijun: number; cloudTop: number; cloudBottom: number; projectedSpanA: number; projectedSpanB: number; position: "above" | "below" | "inside"; chikouVsPastClose: "above" | "below" | "equal" };
}

/** Two bars confirm each pivot. The most recent opposite pivots anchor one leg, not an inferred liquidity pool. */
export function fibonacciZones(bars: readonly Bar[]): MarketOverlays["fibonacci"] {
  const pivots: { index: number; price: number; kind: "high" | "low" }[] = [];
  for (let i = Math.max(2, bars.length - 120); i < bars.length - 2; i++) {
    const b = bars[i];
    if (!b) continue;
    const neighbors = bars.slice(i - 2, i + 3).filter((_, j) => j !== 2);
    const high = neighbors.every(n => b.high > n.high);
    const low = neighbors.every(n => b.low < n.low);
    if (high === low) continue; // Outside bars do not reveal intrabar ordering.
    pivots.push({ index: i, price: high ? b.high : b.low, kind: high ? "high" : "low" });
  }
  const end = pivots.at(-1);
  const start = end ? pivots.slice(0, -1).reverse().find(p => p.kind !== end.kind) : undefined;
  if (!start || !end || (end.kind === "high" ? end.price <= start.price : end.price >= start.price)) return null;
  const leg = end.price - start.price;
  return { direction: leg > 0 ? "up" : "down", start: start.price, end: end.price, startBar: start.index, endBar: end.index,
    levels: [0.236, 0.382, 0.5, 0.618, 0.786].map(ratio => ({ ratio, price: end.price - leg * ratio })),
    extensions: [1.272, 1.618].map(ratio => ({ ratio, price: start.price + leg * ratio })) };
}

/** Library spans are not shifted by displacement. Compare price with the cloud generated 26 bars ago. */
export function marketOverlays(bars: readonly Bar[]): MarketOverlays {
  const empty: MarketOverlays = { source: "Kraken public closed 4h candles", bars: bars.length, fibonacci: null, bollinger: null, ichimoku: null };
  if (bars.some(b => ![b.high, b.low, b.close, b.volume].every(Number.isFinite) || b.low <= 0 || b.high < b.low || b.close < b.low || b.close > b.high || b.volume < 0)) return empty;
  const price = bars.at(-1)?.close;
  if (price === undefined) return empty;
  const bands = BollingerBands.calculate({ values: bars.map(b => b.close), period: 20, stdDev: 2 }).at(-1);
  const cloud = IchimokuCloud.calculate({ high: bars.map(b => b.high), low: bars.map(b => b.low), conversionPeriod: 9, basePeriod: 26, spanPeriod: 52, displacement: 26 });
  const latest = cloud.at(-1), current = cloud.at(-27), pastPrice = bars.at(-27)?.close;
  const top = current ? Math.max(current.spanA, current.spanB) : null;
  const bottom = current ? Math.min(current.spanA, current.spanB) : null;
  const sd = bands ? (bands.upper - bands.middle) / 2 : 0;
  return { ...empty, fibonacci: fibonacciZones(bars),
    bollinger: bands ? { middle: bands.middle, upper: bands.upper, lower: bands.lower, widthPct: bands.middle > 0 ? 100 * (bands.upper - bands.lower) / bands.middle : null, position: price > bands.upper ? "above" : price < bands.lower ? "below" : "inside", z: sd > 0 ? (price - bands.middle) / sd : null } : null,
    ichimoku: latest && top !== null && bottom !== null && pastPrice !== undefined ? { tenkan: latest.conversion, kijun: latest.base, cloudTop: top, cloudBottom: bottom, projectedSpanA: latest.spanA, projectedSpanB: latest.spanB, position: price > top ? "above" : price < bottom ? "below" : "inside", chikouVsPastClose: price > pastPrice ? "above" : price < pastPrice ? "below" : "equal" } : null };
}