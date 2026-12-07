/**
 * Pure readings for the Researcher standard. A missing input returns null.
 * Nothing here places an order or invents a price.
 */
import type { Bar } from "@/domain/market-conditions";

export interface TdSequential {
  /** Current consecutive setup streak. Buy and sell cannot both be positive. */
  readonly buySetup: number;
  readonly sellSetup: number;
  /** Countdown that started on the latest completed 9-count in this window. */
  readonly countdown: number | null;
  readonly countdownSide: "buy" | "sell" | null;
}

/**
 * DeMark setup: each close compared with the close four bars earlier.
 * Nine consecutive prints complete a setup. Countdown then counts
 * non-consecutive bars from that completion: buy when close <= low two
 * bars earlier, sell when close >= high two bars earlier, stopping at 13.
 */
export function tdSequential(
  bars: readonly Pick<Bar, "high" | "low" | "close">[],
): TdSequential | null {
  if (bars.length < 13) return null;
  if (bars.some((bar) => !(bar.close > 0) || !(bar.high >= bar.low) || !(bar.low > 0))) return null;
  let buy = 0;
  let sell = 0;
  let side: "buy" | "sell" | null = null;
  let completedAt = -1;
  for (let i = 4; i < bars.length; i++) {
    const close = bars[i]!.close;
    const prior = bars[i - 4]!.close;
    if (close < prior) {
      buy += 1;
      sell = 0;
      if (buy === 9) {
        side = "buy";
        completedAt = i;
      }
    } else if (close > prior) {
      sell += 1;
      buy = 0;
      if (sell === 9) {
        side = "sell";
        completedAt = i;
      }
    } else {
      buy = 0;
      sell = 0;
    }
  }
  if (!side || completedAt < 2) {
    return { buySetup: buy, sellSetup: sell, countdown: null, countdownSide: null };
  }
  let countdown = 0;
  for (let i = completedAt; i < bars.length; i++) {
    const bar = bars[i]!;
    const ref = bars[i - 2];
    if (!ref) continue;
    const hit = side === "buy" ? bar.close <= ref.low : bar.close >= ref.high;
    if (hit) countdown += 1;
    if (countdown >= 13) break;
  }
  return { buySetup: buy, sellSetup: sell, countdown, countdownSide: side };
}

export interface PiCycle {
  readonly sma111: number;
  readonly sma350Twice: number;
  readonly distancePct: number;
  /** 111-day average above twice the 350-day average on the last close. */
  readonly above: boolean;
  /** That relationship was not true on the previous close. */
  readonly crossedAbove: boolean;
}

/** Pi Cycle Top from daily closes, oldest first. Null until 350 closes exist. */
export function piCycle(closes: readonly number[]): PiCycle | null {
  if (closes.length < 350 || closes.some((close) => !(close > 0))) return null;
  const average = (series: readonly number[], period: number) => {
    const window = series.slice(-period);
    return window.reduce((sum, value) => sum + value, 0) / period;
  };
  const sma111 = average(closes, 111);
  const sma350Twice = average(closes, 350) * 2;
  const price = closes.at(-1)!;
  let crossedAbove = false;
  if (closes.length >= 351) {
    const prior = closes.slice(0, -1);
    const prev111 = average(prior, 111);
    const prev350 = average(prior, 350) * 2;
    crossedAbove = prev111 <= prev350 && sma111 > sma350Twice;
  }
  return {
    sma111,
    sma350Twice,
    distancePct: ((sma111 - sma350Twice) / price) * 100,
    above: sma111 > sma350Twice,
    crossedAbove,
  };
}

export const LARGE_BOOK_LEVEL_USD = 100_000;

export interface LargeBookLevel {
  readonly side: "bid" | "ask";
  readonly price: number;
  readonly quoteUsd: number;
}

/** Single-snapshot levels at or above the declared quote threshold. Not a heatmap. */
export function largeBookLevels(
  book: {
    readonly bids: readonly { price: number; qty: number }[];
    readonly asks: readonly { price: number; qty: number }[];
  },
  thresholdUsd = LARGE_BOOK_LEVEL_USD,
): LargeBookLevel[] {
  const rows: LargeBookLevel[] = [];
  for (const level of book.bids) {
    const quoteUsd = level.price * level.qty;
    if (level.price > 0 && level.qty > 0 && quoteUsd >= thresholdUsd) {
      rows.push({ side: "bid", price: level.price, quoteUsd });
    }
  }
  for (const level of book.asks) {
    const quoteUsd = level.price * level.qty;
    if (level.price > 0 && level.qty > 0 && quoteUsd >= thresholdUsd) {
      rows.push({ side: "ask", price: level.price, quoteUsd });
    }
  }
  return rows.sort((a, b) => b.quoteUsd - a.quoteUsd);
}
