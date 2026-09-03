/**
 * The paper fill engine. Pure: no I/O, no clock read.
 *
 * Paper is not the demo that was deleted. The prices are the real venue's,
 * the model is the real model, the supervisor and the rules are the real
 * ones. The only thing simulated here is whether the order matched, and it is
 * simulated pessimistically on purpose:
 *
 *  - Buying crosses the spread, so a fill happens at the ask, never the mid.
 *    Filling at the mid would manufacture exactly the phantom edge the venue
 *    price fix removed.
 *  - A limit below the ask does not fill. It rests, and fills later only if
 *    the ask actually comes down to it. Most resting orders expire unfilled,
 *    because that is what really happens.
 *  - Size is capped at the shares the book was showing at that price. The
 *    engine never fills more than the venue displayed.
 *  - The venue's minimum order size and tick are respected exactly as the
 *    live path respects them.
 */

export interface PaperBook {
  /** What it costs to buy one share of the proposal's own outcome, in cents. */
  readonly askCents: number;
  /** Shares displayed at that price. Never filled beyond. */
  readonly askShares: number;
}

export interface PaperFillInput {
  readonly limitCents: number;
  readonly shares: number;
  readonly book: PaperBook;
  readonly orderMinSizeShares: number | null;
  readonly tickCents: number | null;
}

export type PaperFill =
  | {
      readonly kind: "filled";
      readonly filledShares: number;
      readonly restingShares: number;
      readonly priceCents: number;
      readonly detail: string;
    }
  | {
      readonly kind: "resting";
      readonly filledShares: 0;
      readonly restingShares: number;
      readonly priceCents: null;
      readonly detail: string;
    }
  | { readonly kind: "refused"; readonly reason: string };

function tickOk(limitCents: number, tickCents: number | null): boolean {
  if (tickCents === null || !(tickCents > 0)) return true;
  const ticks = limitCents / tickCents;
  return Math.abs(ticks - Math.round(ticks)) < 1e-6;
}

export function simulateFill(input: PaperFillInput): PaperFill {
  const { limitCents, shares, book, orderMinSizeShares, tickCents } = input;

  if (!(shares > 0)) return { kind: "refused", reason: "the order is for no shares" };
  if (orderMinSizeShares !== null && shares < orderMinSizeShares) {
    return {
      kind: "refused",
      reason: `the venue's minimum order is ${orderMinSizeShares} shares and this order is ${shares}`,
    };
  }
  if (!tickOk(limitCents, tickCents)) {
    return {
      kind: "refused",
      reason: `${limitCents}c is not a multiple of the venue's ${tickCents}c tick`,
    };
  }

  // A limit under the ask does not buy anything. It rests.
  if (limitCents < book.askCents) {
    return {
      kind: "resting",
      filledShares: 0,
      restingShares: shares,
      priceCents: null,
      detail: `the limit is ${limitCents}c and the ask is ${book.askCents}c, so nothing matched — all ${shares} shares are resting and will fill only if the ask comes down to the limit`,
    };
  }

  // It crosses. It fills at the ask, and only for what the book was showing.
  const available = Math.max(0, Math.floor(book.askShares));
  if (available === 0) {
    return {
      kind: "resting",
      filledShares: 0,
      restingShares: shares,
      priceCents: null,
      detail: "the ask side showed no size, so nothing matched and the order is resting",
    };
  }
  const filledShares = Math.min(shares, available);
  const restingShares = shares - filledShares;
  return {
    kind: "filled",
    filledShares,
    restingShares,
    priceCents: book.askCents,
    detail:
      restingShares === 0
        ? `all ${filledShares} shares crossed at the ask of ${book.askCents}c`
        : `${filledShares} of ${shares} shares crossed at the ask of ${book.askCents}c — that is all the book was showing at that price — and ${restingShares} are resting`,
  };
}
