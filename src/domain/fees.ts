/**
 * Fees. Pure: no I/O.
 *
 * A book that pays no fees is a flattering book, so every fill is charged —
 * paper and live alike. Paper charges the account's own rate; live stores the
 * fee the venue actually reported, and this module is not consulted.
 */

/** Kraken's taker rate at the entry tier. The account may override it. */
export const DEFAULT_TAKER_RATE = 0.0026;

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
  readonly venue: "polymarket" | "kraken";
  readonly size: number;
  readonly priceCents: number;
  readonly rate: number;
}): number {
  return args.venue === "kraken"
    ? spotFeeCents(args.size, args.priceCents, args.rate)
    : predictionFeeCents(args.size, args.priceCents, args.rate);
}
