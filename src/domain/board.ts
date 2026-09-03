import type { Assessment, Question } from "./pricing";

/**
 * What the desk can actually see right now. Every field comes from a live
 * venue read. Nothing here is ever filled in with a guess: a market the model
 * cannot price, or a market whose book is not a market, is carried in
 * `unpriceable` with the reason, never dropped and never given a fake number.
 */

/** Why a market is not on the tradable board. Counted at the top of the list. */
export type RefusalCode =
  | "no_book"
  | "one_sided_book"
  | "settled_price"
  | "spread_exceeds_edge"
  | "near_expiry"
  | "model_saturated"
  | "implausible_edge"
  | "unpriceable_question"
  | "no_feed"
  | "lookback_too_short"
  | "expired";

export const REFUSAL_LABEL: Record<RefusalCode, string> = {
  no_book: "no order book at the venue",
  one_sided_book: "one-sided book — a single side is not a market",
  settled_price: "the venue prices it as settled (bid at or under 1c, ask at or over 99c)",
  spread_exceeds_edge: "the spread is wider than the edge, so there is nothing to win",
  near_expiry: "under 2 hours to settlement — hourly bars say nothing about the next few minutes",
  model_saturated: "the model output is within 2c of certainty",
  implausible_edge: "edge above 25 points: treated as a measurement fault, not a find",
  unpriceable_question: "the model cannot price this question shape",
  no_feed: "no live price feed for the underlying",
  lookback_too_short:
    "the volatility lookback is shorter than the question's horizon — the estimate is not supported by the data",
  expired: "the question has already settled",
};

/**
 * The volatility horizon. Coinbase returns at most 300 candles, so the
 * granularity chooses the lookback. Pricing a four-month barrier off twelve
 * days of hourly bars is the dominant error in the whole model, so the
 * granularity is picked from the question's own time to expiry.
 */
export interface VolHorizon {
  /** Coinbase candle granularity in seconds. */
  readonly granularity: 3600 | 21600 | 86400;
  /** How far back 300 bars of that granularity reach, in days. */
  readonly lookbackDays: number;
  readonly barsPerYear: number;
}

/** Coinbase never returns more than this many candles in one read. */
export const MAX_CANDLES = 300;

export function horizonFor(daysToExpiry: number): VolHorizon {
  if (daysToExpiry < 3) {
    return { granularity: 3600, lookbackDays: (MAX_CANDLES * 3600) / 86400, barsPerYear: 24 * 365 };
  }
  if (daysToExpiry < 30) {
    return { granularity: 21600, lookbackDays: (MAX_CANDLES * 21600) / 86400, barsPerYear: 4 * 365 };
  }
  return { granularity: 86400, lookbackDays: MAX_CANDLES, barsPerYear: 365 };
}


/** One live book, read once per market from GET /book. */
export interface MarketBook {
  readonly bidCents: number;
  readonly askCents: number;
  /** (bid + ask) / 2. The fair reference the model is compared against. */
  readonly midCents: number;
  readonly spreadCents: number;
  /** Displayed depth in dollars, both sides summed. */
  readonly depthUsd: number;
}

export interface PriceableMarket {
  readonly marketId: string;
  readonly conditionId: string;
  readonly tokenId: string;
  readonly slug: string;
  readonly question: Question;
  /** The midpoint for YES, in cents. Edge is measured against this. */
  readonly venueYesCents: number;
  readonly book: MarketBook;
  /** The venue's price tick in cents. null when it did not say. */
  readonly tickCents: number | null;
  /**
   * What it costs to buy the assessed outcome, after crossing the spread and
   * rounded UP to the venue tick. A buy limit below the ask never fills.
   */
  readonly costCents: number;
  /** Model minus cost, in points. The number a trade is actually gated on. */
  readonly crossEdgePoints: number;
  readonly spot: number;
  readonly sigma: number | null;
  /** The candle series the sigma above came from. Shown on the board. */
  readonly horizon: VolHorizon;
  readonly assessment: Assessment;
  readonly liquidityUsd: number | null;
  readonly volume24hUsd: number | null;
  /** The venue's minimum order size in shares. null when it did not say. */
  readonly orderMinSizeShares: number | null;
  /** (symbol, expiry date in UTC). One opinion, however many markets express it. */
  readonly bucket: string;
}


export interface UnpriceableMarket {
  readonly marketId: string;
  readonly conditionId: string;
  readonly question: string;
  readonly code: RefusalCode;
  readonly reason: string;
}

/** An edge so large it is evidence of bad data. Never proposed, always shown. */
export interface ImplausibleEdge {
  readonly marketId: string;
  readonly question: string;
  readonly modelYesCents: number;
  readonly midCents: number;
  readonly bidCents: number;
  readonly askCents: number;
  readonly edgePoints: number;
  readonly hoursToExpiry: number;
}

export interface RefusalCount {
  readonly code: RefusalCode;
  readonly label: string;
  readonly count: number;
}

export interface DeskBoard {
  readonly asOf: number;
  readonly priceable: readonly PriceableMarket[];
  readonly unpriceable: readonly UnpriceableMarket[];
  readonly refusalCounts: readonly RefusalCount[];
  readonly implausible: readonly ImplausibleEdge[];
  /** Symbols the price feed could not answer for, with the reason. */
  readonly feedFailures: readonly { readonly symbol: string; readonly reason: string }[];
}

export interface PriceFeedOk {
  readonly available: true;
  readonly symbol: string;
  readonly spot: number;
  /** Closes for the requested granularity, oldest first. */
  readonly closes: readonly number[];
  readonly barsPerYear: number;
  readonly granularity: number;
  /** How far back the series actually reaches, in days. */
  readonly lookbackDays: number;
  readonly at: number;
}


export interface PriceFeedUnavailable {
  readonly available: false;
  readonly symbol: string;
  readonly reason: string;
}

export type PriceFeed = PriceFeedOk | PriceFeedUnavailable;

/** Hourly bars: 24 * 365 a year. */
export const BARS_PER_YEAR = 24 * 365;

/** Under this, the model's hourly inputs cannot say anything useful. */
export const MIN_HOURS_TO_EXPIRY = 2;
/** A model price this close to 0 or 100 is a certainty, not a trade. */
export const SATURATION_CENTS = 2;
/** Above this, an edge is a measurement fault. */
export const MAX_PLAUSIBLE_EDGE_POINTS = 25;

/** Round a buy limit UP to the venue tick. Rounding down never fills. */
export function roundLimitUpToTick(costCents: number, tickCents: number | null): number {
  if (tickCents === null || !(tickCents > 0)) return Math.round(costCents * 10) / 10;
  const ticks = Math.ceil(costCents / tickCents - 1e-9);
  return Math.min(99, Math.round(ticks * tickCents * 100) / 100);
}
