/**
 * Top-20 scan thresholds. One object, so the Think Tank can tune these on
 * paper without hunting through the checklist. Nothing here places an order.
 *
 * Maker 0.80% and taker 1.60% are round trips: two starter fills at 0.40%
 * maker and 0.80% taker per side. They are this checklist's own limits.
 */
export type RewardRiskAssumption = "maker" | "taker" | "both";

export const SCAN_CHECKLIST = {
  base: {
    /** Closed 4h bars `assess` already requires before it will name a lean. */
    minClosedBars: 60,
  },
  cost: {
    /** Bid/ask spread, percent of the mid. No wider than this passes. */
    maxSpreadPct: 0.15,
  },
  rewardRisk: {
    minRatio: 2,
    makerRoundTripPct: 0.8,
    takerRoundTripPct: 1.6,
    /** Which fee assumption has to clear `minRatio`. Taker is always reported. */
    blockingAssumption: "maker" as RewardRiskAssumption,
  },
  strength: { lookbackBars: 20 },
  adx: { period: 14, threshold: 20 },
  macd: { fast: 12, slow: 26, signal: 9 },
  fibonacci: {
    entryLow: 0.382,
    entryHigh: 0.618,
    stopBeyond: 0.786,
    priorExtreme: 1,
    extension1: 1.272,
    extension2: 1.618,
  },
  pacing: {
    pairGapMs: 1000,
    rateLimitBackoffMs: 1500,
    rateLimitAttempts: 4,
  },
  qc: { retireAfterFailedRechecks: 2 },
  deepCheck: {
    depthLevels: 10,
    /** Thinner side of the public book, in quote USD. A grade note, not a gate. */
    minTopBookQuoteUsd: 25_000,
  },
  knowledge: {
    researchIntervalMs: 7 * 24 * 60 * 60 * 1000,
  },
} as const;
