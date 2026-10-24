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
 * - Kalshi event contracts: an app-managed stop that sells YES when its bid
 *   falls the set % below the entry; the most a contract can lose is its cost.
 */

export interface RuleStopFields {
  readonly stop_loss_pct: number | null;
  readonly trailing_stop_pct: number | null;
}

const on = (x: number | null | undefined): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

/** True when the rule has a fixed or a trailing stop. */
export function ruleHasStop(rule: RuleStopFields): boolean {
  return on(rule.stop_loss_pct) || on(rule.trailing_stop_pct);
}

export const NO_STOP_TEXT = "every rule needs a stop: set a stop-loss % or a trailing stop % above 0";

/** The first rule without a stop, in words; null when every rule has one. */
export function rulesStopProblem(rules: readonly (RuleStopFields & { readonly asset?: string })[]): string | null {
  const i = rules.findIndex((r) => !ruleHasStop(r));
  if (i < 0) return null;
  const asset = rules[i]!.asset ? ` (${rules[i]!.asset})` : "";
  return `Not saved: rule ${i + 1}${asset} has no stop. Every rule needs a stop: set a stop-loss % or a trailing stop % above 0.`;
}

/** The plain text of a rule's stop, for checklists: "stop-loss 5%", "trailing 2%", "stop-loss 5%, trailing 2%". */
export function ruleStopText(rule: RuleStopFields): string {
  const parts: string[] = [];
  if (on(rule.stop_loss_pct)) parts.push(`stop-loss ${rule.stop_loss_pct}%`);
  if (on(rule.trailing_stop_pct)) parts.push(`trailing ${rule.trailing_stop_pct}%`);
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

/** Kalshi event contracts: the app-managed stop must be on. */
export function eventEdgeStopProblem(p: { readonly stop_loss_pct: number }): string | null {
  return on(p.stop_loss_pct) ? null : "Not saved: set the app-managed stop above 0%. It sells YES when its bid falls that far below the entry; the most a contract can lose is what it cost.";
}

/** A position (paper or live) may only be opened with a stop price above zero. */
export function positionStopProblem(stop: number): string | null {
  return Number.isFinite(stop) && stop > 0 ? null : "every position needs a stop: this entry has none, so it was not opened";
}
