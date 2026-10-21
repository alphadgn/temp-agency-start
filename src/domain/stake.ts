import type { SpotEntry, StrategyRule } from "@/domain/strategy";

/** The most a holder may set as the amount for one trade, in USD. */
export const MAX_PER_TRADE_USD = 10_000;

export type StakeChange =
  | { readonly ok: true; readonly rules: StrategyRule[] }
  | { readonly ok: false; readonly reason: string };

/**
 * Sets the amount the TEMP spends on one buy, on every rule of a strategy.
 * Pure. The daily cap is never raised to make room: an amount above any
 * rule's daily cap is refused with the reason.
 */
export function setPerTradeStake(rules: readonly StrategyRule[], usd: number): StakeChange {
  if (!Number.isFinite(usd) || usd <= 0) return { ok: false, reason: "Enter an amount above $0." };
  if (usd > MAX_PER_TRADE_USD) return { ok: false, reason: `The most per trade is $${MAX_PER_TRADE_USD.toLocaleString()}.` };
  if (rules.length === 0) return { ok: false, reason: "This strategy has no rules to change." };
  const amount = Math.round(usd * 100) / 100;
  const over = rules.filter((r) => amount > r.daily_cap_usd);
  if (over.length > 0) {
    const cap = Math.min(...over.map((r) => r.daily_cap_usd));
    return { ok: false, reason: `$${amount.toFixed(2)} is more than the daily cap of $${cap.toFixed(2)}. Lower the amount, or change the daily cap in the strategy file.` };
  }
  return { ok: true, rules: rules.map((r) => ({ ...r, max_stake_usd: amount })) };
}

/**
 * Sets which side of the recent average a spot buy may enter on, on every
 * rule of a strategy. Pure. Every other field is kept; every entry is a buy.
 */
export function setSpotEntry(rules: readonly StrategyRule[], entry: SpotEntry): StakeChange {
  if (rules.length === 0) return { ok: false, reason: "This strategy has no rules to change." };
  return { ok: true, rules: rules.map((r) => ({ ...r, spot_entry: entry })) };
}
