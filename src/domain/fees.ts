/**
 * Fees. Pure: no I/O.
 *
 * A book that pays no fees is a flattering book, so every fill is charged -
 * the fee the venue actually reported is stored, and this module only
 * estimates it before placement.
 */

/**
 * Kraken's fee tier used for every pre-trade estimate: 0.40% maker and 0.80%
 * taker per side (the holder's TradeVolume tier). The old 0.40% taker figure
 * was the maker rate and understated taker cost by half. The fee a fill
 * records stays the fee the venue reported, or the recorded paper rate below.
 */
export const DEFAULT_MAKER_RATE = 0.004;
export const DEFAULT_TAKER_RATE = 0.008;

/**
 * Modelled paper fills keep the 0.40% rate already recorded on maker fills.
 * Pre-trade estimates use DEFAULT_TAKER_RATE / DEFAULT_MAKER_RATE instead.
 */
export const RECORDED_PAPER_FEE_RATE = 0.004;

/**
 * Polymarket charges on the cheaper side of the pair: `rate x min(p, 1-p) x
 * size`. A 50c fill is the most expensive place on the curve; a 2c fill is
 * nearly free, which is exactly how the venue's own schedule behaves.
 */
export function predictionFeeCents(size: number, priceCents: number, rate: number): number {
  if (!(size > 0) || !(rate > 0)) return 0;
  const p = Math.min(Math.max(priceCents / 100, 0), 1);
  return rate * Math.min(p, 1 - p) * size * 100;
}

/** Spot pays on notional. `size` is base units, `priceCents` is cents per unit. */
export function spotFeeCents(size: number, priceCents: number, rate: number): number {
  if (!(size > 0) || !(rate > 0)) return 0;
  return rate * size * priceCents;
}

export function feeForFill(args: {
  readonly venue: "polymarket" | "kraken" | "robinhood";
  readonly size: number;
  readonly priceCents: number;
  readonly rate: number;
}): number {
  return args.venue !== "polymarket"
    ? spotFeeCents(args.size, args.priceCents, args.rate)
    : predictionFeeCents(args.size, args.priceCents, args.rate);
}

/** Take-profit checks use the same taker estimate as every other pre-trade cost. */
export const KRAKEN_STARTER_TAKER_RATE = DEFAULT_TAKER_RATE;

/** What a round trip costs in % of the entry: the fee on both sides plus the slippage allowed. */
export function roundTripCostPct(slippageBps: number, feeRate = KRAKEN_STARTER_TAKER_RATE): number {
  return 2 * feeRate * 100 + Math.max(0, slippageBps) / 100;
}

/** A take-profit at or under the round-trip cost loses money when it is hit. null = no target, nothing to check. */
export function takeProfitShortfall(takeProfitPct: number | null, slippageBps: number, feeRate = KRAKEN_STARTER_TAKER_RATE): string | null {
  if (takeProfitPct === null || !(takeProfitPct > 0)) return null;
  const cost = roundTripCostPct(slippageBps, feeRate);
  if (takeProfitPct > cost) return null;
  return `take-profit ${takeProfitPct}% is not above the round-trip cost of ${cost.toFixed(2)}% (${(feeRate * 100).toFixed(2)}% fee each side plus ${slippageBps}bp slippage), so a hit target would lose money`;
}

export interface RewardRisk {
  readonly roundTripPct: number;
  /** Take-profit minus the round-trip cost. */
  readonly netRewardPct: number;
  /** The stop distance (the wider of stop-loss and trailing stop) plus the round-trip cost. */
  readonly netRiskPct: number;
  /** netReward / netRisk; below 1 means a target pays less than a stop costs. */
  readonly ratio: number;
}

/**
 * Net reward against net risk for one rule, after fees on both sides and the
 * allowed slippage. null when the rule has no target or no stop.
 */
export function netRewardRisk(args: {
  readonly takeProfitPct: number | null;
  readonly stopLossPct: number | null;
  readonly trailingStopPct: number | null;
  readonly slippageBps: number;
  readonly feeRate: number;
}): RewardRisk | null {
  const stop = Math.max(args.stopLossPct ?? 0, args.trailingStopPct ?? 0);
  if (args.takeProfitPct === null || !(args.takeProfitPct > 0) || !(stop > 0)) return null;
  const roundTripPct = roundTripCostPct(args.slippageBps, args.feeRate);
  const netRewardPct = args.takeProfitPct - roundTripPct;
  const netRiskPct = stop + roundTripPct;
  return { roundTripPct, netRewardPct, netRiskPct, ratio: netRewardPct / netRiskPct };
}
