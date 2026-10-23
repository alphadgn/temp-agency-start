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
  if (rule.max_open_positions !== null && openPositions >= rule.max_open_positions) {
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
  /** How far the price moved against the holder, in basis points of the proposal price. */
  readonly movedBps: number;
  readonly breached: boolean;
}

/**
 * The re-price check, in basis points of the price that was proposed. An
 * absolute point tolerance is meaningless across venues: 2 points is a third
 * of a 6c prediction share and nothing at all on a $60,000 bitcoin. Only a
 * move AGAINST the holder counts: a cheaper price is better terms.
 */
export function slippageAgainst(
  proposedCents: number,
  liveCents: number,
  toleranceBps: number,
): SlippageCheck {
  if (!(proposedCents > 0)) return { movedBps: 0, breached: false };
  const movedBps = Math.round(((liveCents - proposedCents) / proposedCents) * 10_000);
  return { movedBps, breached: movedBps > toleranceBps };
}


export const UTC_DAY_MS = 86_400_000;

/** Start of the current UTC day, in epoch milliseconds. */
export function startOfUtcDay(nowMs: number): number {
  return Math.floor(nowMs / UTC_DAY_MS) * UTC_DAY_MS;
}

/* ------------------------------------------------------------ concentration */

/**
 * A bucket is one (symbol, expiry date in UTC) pair. Six long-dated BTC
 * barriers on the same expiry are not six edges: they are one opinion about
 * BTC volatility expressed six times, and the per-trade caps would report
 * full compliance while the whole day's budget went into it.
 */
export function bucketKey(symbol: string, expiryMs: number): string {
  return `${symbol}|${new Date(expiryMs).toISOString().slice(0, 10)}`;
}

export function bucketLabel(bucket: string): string {
  const [symbol, date] = bucket.split("|");
  return `${symbol ?? "?"} settling ${date ?? "?"}`;
}

/**
 * The symbol cap defaults to one trade's stake: one position per coin, so a
 * missing column never lets repeat buys stack up to the whole daily cap.
 */
export function symbolCapUsd(rule: Pick<StrategyRule, "max_symbol_exposure_usd" | "max_stake_usd">): number {
  return rule.max_symbol_exposure_usd ?? rule.max_stake_usd;
}

/** The bucket cap defaults to half the daily cap. */
export function bucketCapUsd(rule: Pick<StrategyRule, "max_bucket_exposure_usd" | "daily_cap_usd">): number {
  return rule.max_bucket_exposure_usd ?? rule.daily_cap_usd / 2;
}

/**
 * The daily cap that applies right now: never more than what has been spent
 * today plus the free cash at the venue. A $150 cap on a $30 account is a $30
 * cap. availableUsd null = not read (paper), so the written cap applies.
 */
export function effectiveDailyCapUsd(
  dailyCapUsd: number,
  availableUsd: number | null,
  spentTodayUsd: number,
): { usd: number; limitedByBalance: boolean } {
  if (availableUsd === null || !Number.isFinite(availableUsd)) return { usd: dailyCapUsd, limitedByBalance: false };
  const ceiling = Math.max(0, spentTodayUsd) + Math.max(0, availableUsd);
  return ceiling < dailyCapUsd ? { usd: Math.floor(ceiling * 100) / 100, limitedByBalance: true } : { usd: dailyCapUsd, limitedByBalance: false };
}

export type ConcentrationBreach =
  | { readonly cap: "max_symbol_exposure"; readonly detail: string }
  | { readonly cap: "max_bucket_exposure"; readonly detail: string };

export interface ConcentrationInputs {
  readonly rule: StrategyRule;
  readonly symbol: string;
  readonly bucket: string;
  /** shares x limit, in cents. */
  readonly costCents: number;
  /** Cents already committed on this symbol: owned and resting alike. */
  readonly symbolExposureCents: number;
  /** Cents already committed in this bucket: owned and resting alike. */
  readonly bucketExposureCents: number;
}

export function concentrationBreach(input: ConcentrationInputs): ConcentrationBreach | null {
  const symbolCap = Math.round(symbolCapUsd(input.rule) * 100);
  const bucketCap = Math.round(bucketCapUsd(input.rule) * 100);
  const symbolAfter = input.symbolExposureCents + input.costCents;
  const bucketAfter = input.bucketExposureCents + input.costCents;
  if (symbolAfter > symbolCap) {
    return {
      cap: "max_symbol_exposure",
      detail: `$${(symbolAfter / 100).toFixed(2)} on ${input.symbol} would pass the $${symbolCapUsd(input.rule).toFixed(2)} symbol exposure cap`,
    };
  }
  if (bucketAfter > bucketCap) {
    return {
      cap: "max_bucket_exposure",
      detail: `$${(bucketAfter / 100).toFixed(2)} on ${bucketLabel(input.bucket)} would pass the $${bucketCapUsd(input.rule).toFixed(2)} cap for one symbol and expiry`,
    };
  }
  return null;
}
