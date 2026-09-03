import type { StrategyRule } from "./strategy";

/**
 * The desk run's own arithmetic. Pure: no I/O, no clock read, callers pass
 * the instant and the counts in. Everything here is a fact about size and
 * caps; nothing here prices anything and nothing here adjudicates.
 */

/** shares = min(max_shares, floor(max_stake_usd * 100 / limit_cents)). */
export function sizeShares(rule: StrategyRule, limitCents: number): number {
  if (!(limitCents > 0)) return 0;
  return Math.min(rule.max_shares, Math.floor((rule.max_stake_usd * 100) / limitCents));
}

export type CapBreach =
  | { readonly cap: "max_stake"; readonly detail: string }
  | { readonly cap: "max_open_positions"; readonly detail: string }
  | { readonly cap: "daily_cap"; readonly detail: string };

export interface CapInputs {
  readonly rule: StrategyRule;
  /** shares x limit, in cents. The whole risk: there is no leverage. */
  readonly costCents: number;
  /** Positions already open for this holder. */
  readonly openPositions: number;
  /** Cents already committed today, before this order. */
  readonly spentTodayCents: number;
}

/**
 * The caps, checked against what is already committed. A breach refuses the
 * order and states the number it broke; nothing is clamped down to fit.
 */
export function capBreach(input: CapInputs): CapBreach | null {
  const { rule, costCents, openPositions, spentTodayCents } = input;
  const stakeCapCents = Math.round(rule.max_stake_usd * 100);
  if (costCents > stakeCapCents) {
    return {
      cap: "max_stake",
      detail: `$${(costCents / 100).toFixed(2)} is over the $${rule.max_stake_usd.toFixed(2)} stake cap for one trade`,
    };
  }
  if (openPositions >= rule.max_open_positions) {
    return {
      cap: "max_open_positions",
      detail: `${openPositions} positions are already open against a cap of ${rule.max_open_positions}`,
    };
  }
  const dailyCapCents = Math.round(rule.daily_cap_usd * 100);
  if (spentTodayCents + costCents > dailyCapCents) {
    return {
      cap: "daily_cap",
      detail: `$${((spentTodayCents + costCents) / 100).toFixed(2)} committed today would pass the $${rule.daily_cap_usd.toFixed(2)} daily cap`,
    };
  }
  return null;
}

export interface SlippageCheck {
  readonly moved: number;
  readonly breached: boolean;
}

/**
 * The re-price check. Only a move AGAINST the holder counts: a cheaper price
 * than the one proposed is better terms, not worse.
 */
export function slippageAgainst(
  proposedCents: number,
  liveCents: number,
  tolerancePoints: number,
): SlippageCheck {
  const moved = Math.round((liveCents - proposedCents) * 10) / 10;
  return { moved, breached: moved > tolerancePoints };
}

export const UTC_DAY_MS = 86_400_000;

/** Start of the current UTC day, in epoch milliseconds. */
export function startOfUtcDay(nowMs: number): number {
  return Math.floor(nowMs / UTC_DAY_MS) * UTC_DAY_MS;
}
