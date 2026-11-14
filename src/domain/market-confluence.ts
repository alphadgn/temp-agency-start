/**
 * 4-hour confluence read. Pure: closed 4h candles in, five named factors, a
 * setup name and a volatility regime out. Informational only: a score never
 * places, proposes or qualifies an order. Missing data scores a factor as not
 * present (fails closed), never as present.
 */
import { ema, emaSeries, rsi } from "@/domain/indicators";
import type { Bar } from "@/domain/market-conditions";

export type Direction = "bullish" | "bearish" | "neutral";
export interface ConfluenceFactor { readonly key: "structure" | "ema_stack" | "momentum" | "key_level" | "divergence"; readonly label: string; readonly present: boolean; readonly detail: string }
export interface Confluence {
  readonly direction: Direction;
  readonly score: number;
  readonly of: 5;
  readonly grade: "high" | "moderate" | "low";
  readonly setup: string;
  readonly factors: readonly ConfluenceFactor[];
  readonly ema200: number | null;
  readonly atr14: number | null;
  readonly volatility: "compression" | "expansion" | "normal" | "unknown";
}

const r2 = (v: number) => (v >= 100 ? Math.round(v * 100) / 100 : Math.round(v * 10000) / 10000);

export function atr(bars: readonly Bar[], period = 14): number | null {
  if (bars.length < period + 1) return null;
  const tr: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i]!, p = bars[i - 1]!;
    tr.push(Math.max(b.high - b.low, Math.abs(b.high - p.close), Math.abs(b.low - p.close)));
  }
  const s = tr.slice(-period);
  return s.reduce((a, v) => a + v, 0) / s.length;
}

/** Swing points: a bar whose high (low) beats `k` bars on each side. */
function swings(bars: readonly Bar[], k = 2) {
  const highs: number[] = [], lows: number[] = [];
  for (let i = k; i < bars.length - k; i++) {
    const w = bars.slice(i - k, i + k + 1);
    if (w.every((b) => b.high <= bars[i]!.high)) highs.push(bars[i]!.high);
    if (w.every((b) => b.low >= bars[i]!.low)) lows.push(bars[i]!.low);
  }
  return { highs, lows };
}

export function structureOf(bars: readonly Bar[]): Direction {
  const { highs, lows } = swings(bars.slice(-40));
  if (highs.length < 2 || lows.length < 2) return "neutral";
  const [h1, h2] = highs.slice(-2) as [number, number];
  const [l1, l2] = lows.slice(-2) as [number, number];
  if (h2 > h1 && l2 > l1) return "bullish";
  if (h2 < h1 && l2 < l1) return "bearish";
  return "neutral";
}

/** Regular divergence over the last 20 closed bars: price makes a new extreme, RSI does not. */
export function divergenceOf(closes: readonly number[]): Direction {
  if (closes.length < 40) return "neutral";
  const rsiAt = (n: number) => rsi(closes.slice(0, n), 14);
  const win = closes.slice(-20), prev = closes.slice(-40, -20);
  const now = closes.length;
  const lowNow = Math.min(...win), lowPrev = Math.min(...prev);
  const hiNow = Math.max(...win), hiPrev = Math.max(...prev);
  const idx = (v: number, from: number, arr: readonly number[]) => from + arr.indexOf(v) + 1;
  const rLowNow = rsiAt(idx(lowNow, now - 20, win)), rLowPrev = rsiAt(idx(lowPrev, now - 40, prev));
  const rHiNow = rsiAt(idx(hiNow, now - 20, win)), rHiPrev = rsiAt(idx(hiPrev, now - 40, prev));
  if (rLowNow !== null && rLowPrev !== null && lowNow < lowPrev && rLowNow > rLowPrev) return "bullish";
  if (rHiNow !== null && rHiPrev !== null && hiNow > hiPrev && rHiNow < rHiPrev) return "bearish";
  return "neutral";
}

export function confluence(bars: readonly Bar[]): Confluence {
  const closes = bars.map((b) => b.close);
  const price = closes.at(-1) ?? null;
  const e20 = ema(closes, 20), e50 = ema(closes, 50), e200 = ema(closes, 200);
  const r = rsi(closes, 14);
  const a = atr(bars, 14);
  const atrSeries = bars.length >= 60 ? Array.from({ length: 30 }, (_, i) => atr(bars.slice(0, bars.length - i), 14)).filter((v): v is number => v !== null) : [];
  const atrAvg = atrSeries.length ? atrSeries.reduce((s, v) => s + v, 0) / atrSeries.length : null;
  const volatility = a === null || atrAvg === null ? "unknown" : a < atrAvg * 0.8 ? "compression" : a > atrAvg * 1.25 ? "expansion" : "normal";

  const structure = structureOf(bars);
  const stack: Direction = price === null || e20 === null || e50 === null ? "neutral"
    : price > e20 && e20 > e50 && (e200 === null || e50 > e200) ? "bullish"
    : price < e20 && e20 < e50 && (e200 === null || e50 < e200) ? "bearish" : "neutral";
  const direction: Direction = structure !== "neutral" ? structure : stack;

  const momentumOk = r !== null && (direction === "bullish" ? r >= 50 && r < 70 : direction === "bearish" ? r <= 50 && r > 30 : false);
  const recent = bars.slice(-30);
  const support = recent.length ? Math.min(...recent.map((b) => b.low)) : null;
  const resistance = recent.length ? Math.max(...recent.map((b) => b.high)) : null;
  const near = (lvl: number | null) => price !== null && lvl !== null && a !== null && Math.abs(price - lvl) <= a * 1.5;
  const atEma = price !== null && e20 !== null && a !== null && Math.abs(price - e20) <= a;
  const keyOk = direction === "bullish" ? near(support) || atEma : direction === "bearish" ? near(resistance) || atEma : false;
  const div = divergenceOf(closes);
  const divOk = direction !== "neutral" && div !== (direction === "bullish" ? "bearish" : "bullish");

  const factors: ConfluenceFactor[] = [
    { key: "structure", label: "Market structure", present: structure !== "neutral" && structure === direction, detail: structure === "bullish" ? "Higher highs and higher lows on 4h" : structure === "bearish" ? "Lower highs and lower lows on 4h" : "No clear swing sequence (range)" },
    { key: "ema_stack", label: "EMA stack 20/50/200", present: stack !== "neutral" && stack === direction, detail: e20 === null || e50 === null ? "Not enough candles" : `EMA20 ${r2(e20)} · EMA50 ${r2(e50)} · EMA200 ${e200 === null ? "unknown" : r2(e200)} (${stack})` },
    { key: "momentum", label: "Momentum regime (RSI 14)", present: momentumOk, detail: r === null ? "RSI unknown" : `RSI ${Math.round(r * 10) / 10}${r >= 70 ? ", overbought" : r <= 30 ? ", oversold" : ""}` },
    { key: "key_level", label: "Key level / EMA20 retest", present: keyOk, detail: direction === "bearish" ? `30-bar resistance ${resistance === null ? "unknown" : r2(resistance)}` : `30-bar support ${support === null ? "unknown" : r2(support)}` },
    { key: "divergence", label: "No opposing RSI divergence", present: divOk, detail: div === "neutral" ? "No regular divergence" : `${div} divergence over the last 20 bars` },
  ];
  const score = factors.filter((f) => f.present).length;
  const grade = score >= 4 ? "high" : score === 3 ? "moderate" : "low";
  const setup = direction === "neutral" ? (volatility === "compression" ? "Consolidation / range coil (no trade)" : "Range, no directional setup (no trade)")
    : div !== "neutral" && div !== direction ? `${direction === "bullish" ? "Bullish" : "Bearish"} trend with opposing divergence (caution)`
    : atEma ? `${direction === "bullish" ? "Bullish trend pullback into EMA20" : "Bearish trend rally into EMA20"}`
    : volatility === "compression" ? `${direction === "bullish" ? "Bullish" : "Bearish"} trend, volatility coiling`
    : `${direction === "bullish" ? "Bullish" : "Bearish"} trend continuation, extended from EMA20`;
  return { direction, score, of: 5, grade, setup, factors, ema200: e200 === null ? null : r2(e200), atr14: a === null ? null : r2(a), volatility };
}
