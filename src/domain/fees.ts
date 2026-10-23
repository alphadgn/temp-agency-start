/**
 * Fees. Pure: no I/O.
 *
 * A book that pays no fees is a flattering book, so every fill is charged -
 * the fee the venue actually reported is stored, and this module only
 * estimates it before placement.
 */

/**
 * Kraken's taker rate used for every pre-trade estimate: 0.40% per side, the
 * published lowest-volume tier (https://www.kraken.com/features/fee-schedule)
 * and what the founder's own fills were charged. The fee the venue reports is
 * what is stored on a fill; this is only the estimate.
 */
export const DEFAULT_TAKER_RATE = 0.004;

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

/** Same 0.40% per side: the take-profit check and the estimate use one rate. */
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
