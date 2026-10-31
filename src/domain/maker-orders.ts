/**
 * Limit (maker) entries and the exit legs that follow them. Pure: no clock,
 * no network. Every field here is optional on a rule; absent, the desk and
 * the exits engine behave exactly as before (marketable limit GTC entry,
 * native stop or trailing stop placed at once). Nothing in this module turns
 * itself on.
 *
 * Kraken facts this relies on (AddOrder docs, checked 2026-10-31):
 * - `oflags=post` makes a limit order post-only: Kraken cancels it instead of
 *   letting it take liquidity.
 * - `ordertype=trailing-stop` with `price="+<n>%"` trails the high by n%.
 * - Kraken reserves the coins for each open sell, so only ONE exit order can
 *   rest on a position's coins at a time; the others are watched by the app
 *   and the resting leg is cancelled before the app sells (one fills, the
 *   others are cancelled).
 */

export type EntryOrderType = "market" | "limit_post_only";

export interface MakerRuleFields {
  readonly entry_order_type?: EntryOrderType | null | undefined;
  readonly cancel_after_bars?: number | null | undefined;
  readonly trail_mode?: "pct" | "atr" | null | undefined;
  readonly trail_atr_mult?: number | null | undefined;
  readonly trail_start_after_r?: boolean | null | undefined;
  readonly stop_mode?: "pct" | "atr" | null | undefined;
  readonly stop_atr_mult?: number | null | undefined;
  readonly take_profit_post_only?: boolean | null | undefined;
}

export const DEFAULT_CANCEL_AFTER_BARS = 3;

export interface EntryOrderSettings {
  readonly type: EntryOrderType;
  /** Bars an unfilled limit may rest; null for "market". */
  readonly cancelAfterBars: number | null;
}

/** Absent = "market" (today's marketable limit GTC). */
export function entryOrderOf(rule: MakerRuleFields | null | undefined): EntryOrderSettings {
  if (rule?.entry_order_type !== "limit_post_only") return { type: "market", cancelAfterBars: null };
  const n = rule.cancel_after_bars;
  return { type: "limit_post_only", cancelAfterBars: Number.isInteger(n) && n! >= 1 ? n! : DEFAULT_CANCEL_AFTER_BARS };
}

/** When an unfilled post-only limit placed at `placedAtMs` must be cancelled. */
export function cancelAfterAt(placedAtMs: number, barMinutes: number, bars: number): number {
  return placedAtMs + Math.max(1, bars) * Math.max(1, barMinutes) * 60_000;
}

export type LimitExpiry =
  | { readonly kind: "resting" }
  | { readonly kind: "missed"; readonly detail: string }
  | { readonly kind: "partial"; readonly filled: number; readonly detail: string }
  | { readonly kind: "filled" };

/**
 * What to do with a post-only entry at `now`: keep it, or cancel it. Unfilled
 * = "missed" (logged, nothing bought). Partly filled = cancel the rest and keep
 * what filled as the position.
 */
export function limitExpiry(args: { readonly now: number; readonly cancelAt: number; readonly volume: number; readonly executed: number; readonly windowMs: number }): LimitExpiry {
  if (args.executed >= args.volume - 1e-12) return { kind: "filled" };
  if (args.now < args.cancelAt) return { kind: "resting" };
  const w = windowLabel(args.windowMs);
  if (!(args.executed > 0)) return { kind: "missed", detail: `missed: the limit was not filled within ${w}, so it was cancelled and nothing was bought` };
  return { kind: "partial", filled: args.executed, detail: `partly filled (${args.executed} of ${args.volume}) within ${w}; the rest was cancelled and the filled part is the position` };
}

export function windowLabel(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${min} minute${min === 1 ? "" : "s"}`;
  const h = Math.round((min / 60) * 10) / 10;
  return `${h} hour${h === 1 ? "" : "s"}`;
}

/* ------------------------------------------------------------- exit legs */

export interface StopPlan {
  /** Stationary stop distance, % of the entry (app-managed). */
  readonly stopPct: number;
  readonly stopPrice: number;
}

/** The stationary stop from a % or ×ATR(14). Null when ATR is needed but unknown: the entry must not open. */
export function stationaryStop(rule: MakerRuleFields & { readonly stop_loss_pct?: number | null | undefined }, entry: number, atrPct: number | null): StopPlan | null {
  const pct = rule.stop_mode === "atr"
    ? (atrPct !== null && rule.stop_atr_mult ? rule.stop_atr_mult * atrPct : null)
    : rule.stop_loss_pct ?? null;
  if (pct === null || !(pct > 0) || !(entry > 0)) return null;
  return { stopPct: pct, stopPrice: entry * (1 - pct / 100) };
}

export interface TrailPlan {
  /** Kraken trailing offset, % (rounded to 2 dp as Kraken accepts). */
  readonly trailPct: number;
  /** High at which the native trailing stop is placed; 0 = at once. */
  readonly activation: number;
}

/**
 * The native trailing stop. "×ATR" is converted to a % at the entry, since
 * Kraken trails by a fixed offset. "Start after +1R": placed once the high
 * reaches entry + one stationary-stop distance.
 */
export function trailPlan(rule: MakerRuleFields & { readonly trailing_stop_pct?: number | null | undefined }, entry: number, stop: StopPlan, atrPct: number | null): TrailPlan | null {
  const pct = rule.trail_mode === "atr"
    ? (atrPct !== null && rule.trail_atr_mult ? rule.trail_atr_mult * atrPct : null)
    : rule.trailing_stop_pct ?? null;
  if (pct === null || !(pct > 0)) return null;
  const activation = rule.trail_start_after_r === true ? entry * (1 + stop.stopPct / 100) : 0;
  return { trailPct: Math.round(pct * 100) / 100, activation };
}

export function trailActive(plan: TrailPlan | null, high: number): boolean {
  return plan !== null && high >= plan.activation;
}

export type ExitLeg =
  | { readonly role: "trailing"; readonly trailPct: number }
  | { readonly role: "take_profit"; readonly price: number; readonly postOnly: boolean }
  | { readonly role: "stop"; readonly price: number };

export interface ExitLegs {
  /** The one order resting on the coins at the venue. */
  readonly venue: ExitLeg;
  /** Watched by the app every minute; on a trigger the venue leg is cancelled first. */
  readonly app: readonly ExitLeg[];
}

/**
 * Which exit rests at Kraken and which the app watches. Once trailing is
 * active it rests natively. Before that, a maker take-profit rests if set;
 * otherwise the stationary stop also rests natively (stronger than app-only),
 * while the app still enforces it every minute.
 */
export function exitLegs(args: { readonly stop: StopPlan; readonly trail: TrailPlan | null; readonly high: number; readonly takeProfit: number | null; readonly takeProfitPostOnly: boolean }): ExitLegs {
  const stopLeg: ExitLeg = { role: "stop", price: args.stop.stopPrice };
  const tpLeg: ExitLeg | null = args.takeProfit === null ? null : { role: "take_profit", price: args.takeProfit, postOnly: args.takeProfitPostOnly };
  if (args.trail && trailActive(args.trail, args.high)) {
    return { venue: { role: "trailing", trailPct: args.trail.trailPct }, app: tpLeg ? [stopLeg, tpLeg] : [stopLeg] };
  }
  if (tpLeg && args.takeProfitPostOnly) return { venue: tpLeg, app: [stopLeg] };
  return { venue: stopLeg, app: tpLeg ? [tpLeg] : [] };
}

export interface OpenLeg {
  readonly orderId: string;
  readonly role: ExitLeg["role"];
}

/** One leg filled: every other open exit leg on the same coins is cancelled. */
export function ocoCancels(filledOrderId: string, open: readonly OpenLeg[]): string[] {
  return open.filter((l) => l.orderId !== filledOrderId).map((l) => l.orderId);
}

/**
 * The app's watched leg triggered: cancel the resting venue leg BEFORE the
 * market sell, or Kraken refuses the sell for insufficient free coins.
 */
export function appTriggerSequence(venueOrderId: string | null): ("cancel_venue_leg" | "sell")[] {
  return venueOrderId ? ["cancel_venue_leg", "sell"] : ["sell"];
}
