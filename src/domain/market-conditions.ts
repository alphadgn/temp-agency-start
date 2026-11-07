/**
 * Current Market Conditions, NFA. Pure: closed 4h candles in, a lean out.
 * Informational only; nothing here can place an order. NO TRADE is a valid
 * result and is the answer whenever trend and momentum disagree.
 */
import { ema, rsi, sma } from "@/domain/indicators";

export const WATCHLIST = [
  { asset: "BTC", krakenPair: "XBTUSD" },
  { asset: "ETH", krakenPair: "ETHUSD" },
  { asset: "SOL", krakenPair: "SOLUSD" },
] as const;

export const RUN_EVERY_MS = 4 * 60 * 60 * 1000;

export interface Bar {
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
}

export type Lean = "long" | "short" | "no_trade";
export type Confidence = "low" | "medium" | "high";

export interface Assessment {
  readonly price: number | null;
  readonly lean: Lean;
  readonly confidence: Confidence;
  readonly entryIdea: string | null;
  readonly invalidation: number | null;
  readonly indicators: { rsi14: number | null; ema20: number | null; ema50: number | null; trend: "up" | "down" | "flat" | "unknown"; volumeRatio: number | null };
  readonly reason: string;
}

const round = (v: number) => (v >= 100 ? Math.round(v * 100) / 100 : Math.round(v * 10000) / 10000);

export function assess(bars: readonly Bar[]): Assessment {
  const closes = bars.map((b) => b.close);
  const price = closes.at(-1) ?? null;
  const r = rsi(closes, 14);
  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  const vols = bars.map((b) => b.volume);
  const avgVol = sma(vols.slice(0, -1), 20);
  const volumeRatio = avgVol && avgVol > 0 && vols.length ? vols.at(-1)! / avgVol : null;
  const trend = price === null || e20 === null || e50 === null ? "unknown" : e20 > e50 && price > e20 ? "up" : e20 < e50 && price < e20 ? "down" : "flat";
  const indicators = { rsi14: r === null ? null : Math.round(r * 10) / 10, ema20: e20 === null ? null : round(e20), ema50: e50 === null ? null : round(e50), trend, volumeRatio: volumeRatio === null ? null : Math.round(volumeRatio * 100) / 100 } as const;

  if (price === null || r === null || trend === "unknown" || bars.length < 60) {
    return { price, lean: "no_trade", confidence: "low", entryIdea: null, invalidation: null, indicators, reason: "Not enough closed 4h candles to read trend and RSI." };
  }
  const recent = bars.slice(-10);
  const volOk = volumeRatio !== null && volumeRatio >= 1;
  if (trend === "up" && r < 70) {
    const strong = r >= 50 && r <= 65;
    return {
      price, lean: "long", confidence: strong && volOk ? "high" : strong || volOk ? "medium" : "low",
      entryIdea: `Pullback toward the 20-period EMA near ${round(e20!)}`,
      invalidation: round(Math.min(...recent.map((b) => b.low))),
      indicators, reason: `Price above a rising EMA20/EMA50, RSI ${indicators.rsi14} not overbought.`,
    };
  }
  if (trend === "down" && r > 30) {
    const strong = r <= 50 && r >= 35;
    return {
      price, lean: "short", confidence: strong && volOk ? "high" : strong || volOk ? "medium" : "low",
      entryIdea: `Bounce toward the 20-period EMA near ${round(e20!)} failing`,
      invalidation: round(Math.max(...recent.map((b) => b.high))),
      indicators, reason: `Price below a falling EMA20/EMA50, RSI ${indicators.rsi14} not oversold.`,
    };
  }
  const why = trend === "flat" ? "EMA20 and EMA50 disagree with price" : trend === "up" ? `uptrend but RSI ${indicators.rsi14} is overbought` : `downtrend but RSI ${indicators.rsi14} is oversold`;
  return { price, lean: "no_trade", confidence: "medium", entryIdea: null, invalidation: null, indicators, reason: `No trade: ${why}.` };
}

/** One run per 4-hour UTC slot. */
export function runSlot(now: number): string {
  return new Date(Math.floor(now / RUN_EVERY_MS) * RUN_EVERY_MS).toISOString();
}
