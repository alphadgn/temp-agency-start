import { strategyRuleSchema, type SpotEntry, type StrategyRule } from "@/domain/strategy";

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

/**
 * Sets the RSI levels on every rule of a strategy. Pure. Buy at or below
 * `buyBelow` (0 = off), sell an app-opened position in profit at or above
 * `sellAbove` (100 = off). Both on: buy must be lower than sell.
 */
export function setRsiLevels(rules: readonly StrategyRule[], buyBelow: number, sellAbove: number): StakeChange {
  if (rules.length === 0) return { ok: false, reason: "This strategy has no rules to change." };
  if (!Number.isFinite(buyBelow) || buyBelow < 0 || buyBelow >= 100) return { ok: false, reason: "RSI buy level must be 0 (off) up to 99." };
  if (!Number.isFinite(sellAbove) || sellAbove <= 0 || sellAbove > 100) return { ok: false, reason: "RSI sell level must be 1 up to 100 (off)." };
  if (buyBelow > 0 && sellAbove < 100 && buyBelow >= sellAbove) return { ok: false, reason: "The RSI buy level must be lower than the sell level." };
  const next = rules.map((r) => ({ ...r, rsi_buy_below: buyBelow, rsi_sell_above: sellAbove }));
  for (const r of next) {
    const ok = strategyRuleSchema.safeParse(r);
    if (!ok.success) return { ok: false, reason: ok.error.issues[0]?.message ?? "Those RSI levels do not fit this strategy." };
  }
  return { ok: true, rules: next };
}

export interface RuleNumbers {
  /** Entry edge, % away from the hourly mean (spot). */
  readonly spot_edge_floor_points: number;
  /** null or 0 = off. */
  readonly stop_loss_pct: number | null;
  readonly take_profit_pct: number | null;
  readonly trailing_stop_pct: number | null;
  readonly max_stake_usd: number;
  readonly max_open_positions: number;
  readonly daily_cap_usd: number;
}

/**
 * Sets the editable numbers on every rule of a holder's own strategy. Pure.
 * Each rule is re-validated against the strategy schema, so an edit can never
 * save a rule an upload would have refused. 0 or empty switches an exit off.
 */
export function setRuleNumbers(rules: readonly StrategyRule[], n: RuleNumbers): StakeChange {
  if (rules.length === 0) return { ok: false, reason: "This strategy has no rules to change." };
  const off = (v: number | null) => (v === null || v === 0 ? null : v);
  if (!Number.isFinite(n.max_stake_usd) || n.max_stake_usd <= 0) return { ok: false, reason: "Enter a stake above $0." };
  if (n.max_stake_usd > MAX_PER_TRADE_USD) return { ok: false, reason: `The most per trade is $${MAX_PER_TRADE_USD.toLocaleString()}.` };
  if (!Number.isInteger(n.max_open_positions) || n.max_open_positions < 1) return { ok: false, reason: "Max open must be a whole number of 1 or more." };
  if (!(n.daily_cap_usd > 0)) return { ok: false, reason: "Enter a daily cap above $0." };
  if (n.max_stake_usd > n.daily_cap_usd) return { ok: false, reason: `$${n.max_stake_usd} a trade is more than the $${n.daily_cap_usd} daily cap.` };
  for (const [label, v] of [["stop-loss", n.stop_loss_pct], ["take-profit", n.take_profit_pct], ["trailing stop", n.trailing_stop_pct]] as const) {
    if (v !== null && (!Number.isFinite(v) || v < 0)) return { ok: false, reason: `The ${label} must be 0 (off) or a positive %.` };
  }
  const next = rules.map((r) => ({
    ...r,
    spot_edge_floor_points: n.spot_edge_floor_points,
    stop_loss_pct: off(n.stop_loss_pct),
    take_profit_pct: off(n.take_profit_pct),
    trailing_stop_pct: off(n.trailing_stop_pct),
    max_stake_usd: Math.round(n.max_stake_usd * 100) / 100,
    max_open_positions: n.max_open_positions,
    daily_cap_usd: Math.round(n.daily_cap_usd * 100) / 100,
  }));
  for (const r of next) {
    const ok = strategyRuleSchema.safeParse(r);
    if (!ok.success) {
      const issue = ok.error.issues[0];
      return { ok: false, reason: issue ? `${issue.path.join(".") || "rule"}: ${issue.message}` : "Those numbers do not fit this strategy." };
    }
  }
  return { ok: true, rules: next };
}
