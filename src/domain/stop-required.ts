/**
 * Every strategy and every trade has a stop-loss. Pure: no I/O.
 *
 * - Re-entry / User data rules: a fixed stop-loss % or a trailing stop %
 *   (0 means off and does not count).
 * - Perfect Pullback: a structural stop under the trigger candle (always set).
 * - Short (paper): a stop-loss % above the entry (schema minimum 0.01%).
 * - Kalshi Perps: an ATR stop (schema minimum 0.1 ATR) that must sit well
 *   inside the liquidation price (entries refused within 2x the stop distance).
 * - The Hedge Point: structure + ATR, ATR-only or fixed % (always set).
 * - Prediction markets (Kalshi event contracts, Polymarket): exempt. They
 *   never use a stop-loss; the most a contract can lose is the premium paid
 *   (see src/domain/category-rules.ts).
 */

export interface RuleStopFields {
  readonly stop_loss_pct: number | null;
  readonly trailing_stop_pct: number | null;
  /** A trailing stop by ×ATR(14) counts as the trailing stop. */
  readonly trail_mode?: "pct" | "atr" | null | undefined;
  readonly trail_atr_mult?: number | null | undefined;
}

const trailingOn = (r: RuleStopFields) => (typeof r.trailing_stop_pct === "number" && r.trailing_stop_pct > 0) || (r.trail_mode === "atr" && typeof r.trail_atr_mult === "number" && r.trail_atr_mult > 0);

const on = (x: number | null | undefined): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

/**
 * The pre-filled stops (set by the holder 2026-10-25): both are % of the
 * individual trade amount (the stake), never of the asset or the account.
 * On buy-only spot with no leverage a stop price `pct` below the fill loses
 * exactly `pct` of the trade amount, before fees.
 */
export const DEFAULT_STOP_LOSS_PCT = 3.5;
export const DEFAULT_TRAILING_STOP_PCT = 3.5;

/** True only when the rule has BOTH a stop-loss and a trailing stop above 0. */
export function ruleHasStop(rule: RuleStopFields): boolean {
  return on(rule.stop_loss_pct) && trailingOn(rule);
}

export const NO_STOP_TEXT = "every rule needs both a stop-loss % and a trailing stop % above 0 (percent of the trade amount)";

/** The first rule missing either stop, in words; null when every rule has both. */
/**
 * "Start trailing after +1R" (founder-approved exception, 2026-10-31): until
 * the trade is up one stationary-stop distance, only the stationary stop
 * protects it (in place from entry); at +1R the native trailing stop is
 * placed. Both stops are still required on the rule.
 */
export const TRAIL_AFTER_R_ALLOWED = true;
export const TRAIL_AFTER_R_TEXT = "Not saved: \"start trailing after +1R\" is not enabled. Every trade must open with both a stop-loss and a trailing stop in place.";

export function rulesStopProblem(rules: readonly (RuleStopFields & { readonly asset?: string; readonly trail_start_after_r?: boolean | null | undefined })[]): string | null {
  if (!TRAIL_AFTER_R_ALLOWED && rules.some((r) => r.trail_start_after_r === true)) return TRAIL_AFTER_R_TEXT;
  const i = rules.findIndex((r) => !ruleHasStop(r));
  if (i < 0) return null;
  const r = rules[i]!;
  const asset = r.asset ? ` (${r.asset})` : "";
  const missing = [!on(r.stop_loss_pct) ? "stop-loss" : null, !trailingOn(r) ? "trailing stop" : null].filter(Boolean).join(" and ");
  return `Not saved: rule ${i + 1}${asset} has no ${missing}. Every rule needs both a stop-loss % and a trailing stop % above 0, as a percent of the trade amount.`;
}

/** Stop dollars for one trade: pct of the trade amount (stake), never of the asset price level or the account. */
export function stopLossUsdOfTrade(tradeAmountUsd: number, pct: number): number {
  if (!(tradeAmountUsd > 0) || !(pct > 0)) return 0;
  return Math.round(tradeAmountUsd * (pct / 100) * 100) / 100;
}

/** The plain text of a rule's stop, for checklists: "stop-loss 5%", "trailing 2%", "stop-loss 5%, trailing 2%". */
export function ruleStopText(rule: RuleStopFields): string {
  const parts: string[] = [];
  if (on(rule.stop_loss_pct)) parts.push(`stop-loss ${rule.stop_loss_pct}%`);
  if (on(rule.trailing_stop_pct)) parts.push(`trailing ${rule.trailing_stop_pct}%`);
  else if (rule.trail_mode === "atr" && on(rule.trail_atr_mult)) parts.push(`trailing ${rule.trail_atr_mult}x ATR(14)`);
  return parts.length ? parts.join(", ") : "none";
}

/**
 * The trailing offset to place natively at the venue, or null for a plain
 * stop-loss order. Trailing is used when it is set and at least as tight as
 * any fixed stop: a looser native trail would sit below the configured stop.
 */
export function nativeTrailingPct(rule: Partial<RuleStopFields> | null | undefined): number | null {
  if (!rule) return null;
  const trail = rule.trailing_stop_pct ?? null;
  const fixed = rule.stop_loss_pct ?? null;
  if (!on(trail)) return null;
  if (on(fixed) && fixed < trail) return null;
  return trail;
}

/** A position (paper or live) may only be opened with a stop price above zero. */
export function positionStopProblem(stop: number): string | null {
  return Number.isFinite(stop) && stop > 0 ? null : "every position needs a stop: this entry has none, so it was not opened";
}
