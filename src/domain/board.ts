import type { Assessment, Question } from "./pricing";

/**
 * What the desk can actually see right now. Every field comes from a live
 * venue read. Nothing here is ever filled in with a guess: a market the model
 * cannot price is carried in `unpriceable` with the reason, never dropped and
 * never given a fake number.
 */

export interface PriceableMarket {
  readonly marketId: string;
  readonly conditionId: string;
  readonly tokenId: string;
  readonly slug: string;
  readonly question: Question;
  /** What the venue charges for YES, in cents. */
  readonly venueYesCents: number;
  readonly spot: number;
  readonly sigma: number | null;
  readonly assessment: Assessment;
  readonly liquidityUsd: number | null;
  readonly volume24hUsd: number | null;
  /** The venue's minimum order size in shares. null when it did not say. */
  readonly orderMinSizeShares: number | null;
}

export interface UnpriceableMarket {
  readonly marketId: string;
  readonly conditionId: string;
  readonly question: string;
  readonly reason: string;
}

export interface DeskBoard {
  readonly asOf: number;
  readonly priceable: readonly PriceableMarket[];
  readonly unpriceable: readonly UnpriceableMarket[];
  /** Symbols the price feed could not answer for, with the reason. */
  readonly feedFailures: readonly { readonly symbol: string; readonly reason: string }[];
}

export interface PriceFeedOk {
  readonly available: true;
  readonly symbol: string;
  readonly spot: number;
  /** Hourly closes, oldest first. */
  readonly closes: readonly number[];
  readonly barsPerYear: number;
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
