/**
 * The trading account. Pure: no I/O, no clock read.
 *
 * A balance is never a stored number. It is a fold of an append-only journal,
 * and replaying the journal reproduces it exactly. Paper and live share one
 * journal so switching books does not fork the history; every entry says which
 * book it belonged to.
 */

export type AccountEntryKind =
  | "funding"
  | "reset"
  | "reserve"
  | "release"
  | "debit"
  | "credit"
  | "fee";

export interface AccountEntry {
  readonly kind: AccountEntryKind;
  /** Signed cents. A debit and a fee are negative; funding is positive. */
  readonly amountCents: number;
}

export interface AccountBalance {
  /** Cash in the book, folded from the journal. */
  readonly balanceCents: number;
  /** Cash committed to orders that are resting and have not filled. */
  readonly reservedCents: number;
  /** What an order can actually be funded from. */
  readonly availableCents: number;
}

/** Reserving does not move cash; it withholds it. So the two folds are separate. */
export function foldAccount(entries: readonly AccountEntry[]): AccountBalance {
  let balanceCents = 0;
  let reservedCents = 0;
  for (const e of entries) {
    if (e.kind === "reserve" || e.kind === "release") reservedCents += e.amountCents;
    else balanceCents += e.amountCents;
  }
  // A release can never take the reservation below nothing.
  reservedCents = Math.max(0, reservedCents);
  return {
    balanceCents,
    reservedCents,
    availableCents: balanceCents - reservedCents,
  };
}

export interface FundingRefusal {
  readonly cap: "insufficient_funds";
  readonly detail: string;
}

/**
 * The whole point of a paper account: an order the book cannot fund is
 * refused, and the refusal names both numbers.
 */
export function fundingShortfall(
  available: AccountBalance,
  requiredCents: number,
): FundingRefusal | null {
  if (requiredCents <= available.availableCents) return null;
  return {
    cap: "insufficient_funds",
    detail: `Available $${(available.availableCents / 100).toFixed(2)}, required $${(requiredCents / 100).toFixed(2)}`,
  };
}

/** Default paper funding: $10,000. The holder can set another and reset to it. */
export const DEFAULT_STARTING_BALANCE_CENTS = 1_000_000;
