/**
 * Exit safety: sizing a sell to what the venue actually holds, reading a
 * native stop's outcome, and backing off (then alerting) when an exit keeps
 * failing. Pure: no I/O.
 */

/** After this many consecutive failures the holder is alerted (push, email, banner). */
export const EXIT_ALERT_AFTER = 3;

/** Minutes to wait before the next attempt after `failures` consecutive failures. */
export function backoffMinutes(failures: number): number {
  if (failures <= 1) return 1;
  if (failures === 2) return 2;
  if (failures === 3) return 5;
  if (failures === 4) return 15;
  if (failures === 5) return 30;
  return 60;
}

export interface FailureState {
  readonly failures: number;
  readonly alertedAtMs: number | null;
}

export interface FailureStep {
  readonly failures: number;
  readonly retryAtMs: number;
  /** True exactly once per streak: when the streak reaches EXIT_ALERT_AFTER. */
  readonly alert: boolean;
}

/** One more failure in the streak: when to try again, and whether to alert now. */
export function nextFailure(prev: FailureState, nowMs: number): FailureStep {
  const failures = prev.failures + 1;
  return {
    failures,
    retryAtMs: nowMs + backoffMinutes(failures) * 60_000,
    alert: failures >= EXIT_ALERT_AFTER && prev.alertedAtMs === null,
  };
}

/** Whether an attempt may run now (no retry time, or it has passed). */
export function mayAttempt(retryAtMs: number | null, nowMs: number): boolean {
  return retryAtMs === null || nowMs >= retryAtMs;
}

/** Round a quantity DOWN to the venue's lot precision. Never up: rounding up sells what is not there. */
export function floorToLot(qty: number, lotDecimals: number): number {
  if (!(qty > 0)) return 0;
  const f = Math.pow(10, Math.max(0, Math.min(12, lotDecimals)));
  // The small epsilon keeps 0.00238515 from flooring to 0.00238514 through float error.
  return Math.floor(qty * f + 1e-7) / f;
}

export type ExitSizing =
  | { readonly ok: true; readonly volume: number; readonly limitedByBalance: boolean; readonly detail: string }
  | { readonly ok: false; readonly code: "nothing_available" | "below_ordermin" | "below_costmin"; readonly volume: number; readonly detail: string };

/**
 * Size a sell: min(remaining app-opened quantity, free base balance at the
 * venue), rounded down to the lot, then checked against the venue minimums.
 * `availableBase` null = the balance could not be read: the remaining
 * quantity is used and the venue decides.
 */
export function sizeExitSell(args: {
  readonly remainingQty: number;
  readonly availableBase: number | null;
  readonly lotDecimals: number;
  readonly orderMin: number;
  readonly costMin: number | null;
  readonly price: number | null;
  readonly base: string;
  readonly venueName: string;
}): ExitSizing {
  const limitedByBalance = args.availableBase !== null && args.availableBase < args.remainingQty;
  const raw = args.availableBase === null ? args.remainingQty : Math.min(args.remainingQty, Math.max(0, args.availableBase));
  const volume = floorToLot(raw, args.lotDecimals);
  const held = args.availableBase === null ? "" : ` (${args.venueName} holds ${trim(args.availableBase)} ${args.base} free; the position records ${trim(args.remainingQty)})`;
  if (!(volume > 0)) {
    return { ok: false, code: "nothing_available", volume: 0, detail: `no ${args.base} available to sell at ${args.venueName}${held}` };
  }
  if (args.orderMin > 0 && volume < args.orderMin) {
    return {
      ok: false,
      code: "below_ordermin",
      volume,
      detail: `${trim(volume)} ${args.base} available to sell is under ${args.venueName}'s minimum order of ${trim(args.orderMin)} ${args.base}${held}: it cannot be sold there`,
    };
  }
  if (args.costMin !== null && args.costMin > 0 && args.price !== null && volume * args.price < args.costMin) {
    return {
      ok: false,
      code: "below_costmin",
      volume,
      detail: `${trim(volume)} ${args.base} is worth $${(volume * args.price).toFixed(2)}, under ${args.venueName}'s minimum order value of $${args.costMin.toFixed(2)}${held}`,
    };
  }
  return {
    ok: true,
    volume,
    limitedByBalance,
    detail: limitedByBalance ? `selling ${trim(volume)} ${args.base}, all that is free${held}` : `selling ${trim(volume)} ${args.base}`,
  };
}

export type StopOutcome = "open" | "filled" | "partly_filled_then_closed" | "cancelled" | "unknown";

/** What happened to a native stop order, from the venue's order status. */
export function protectiveStopOutcome(order: { status: string; volume: number; volumeExecuted: number } | null): StopOutcome {
  if (!order) return "unknown";
  const s = order.status.toLowerCase();
  if (s === "open" || s === "pending") return "open";
  if (s === "closed") return order.volumeExecuted >= order.volume - 1e-12 ? "filled" : order.volumeExecuted > 0 ? "partly_filled_then_closed" : "cancelled";
  if (s === "canceled" || s === "cancelled" || s === "expired") return order.volumeExecuted > 0 ? "partly_filled_then_closed" : "cancelled";
  return "unknown";
}

/**
 * Kraken's minimum order in dollars at a price: the larger of ordermin x price
 * and costmin, converted to USD, plus a fee buffer (taker fee and 10% of the
 * minimum) so a stake just at the minimum is not refused after fees or a tick.
 */
export function minimumOrderUsd(args: {
  readonly orderMin: number;
  readonly costMin: number | null;
  readonly price: number;
  readonly usdRate: number;
  readonly feeRate: number;
}): number | null {
  if (!(args.price > 0) || !(args.usdRate > 0)) return null;
  const quote = Math.max(args.orderMin * args.price, args.costMin ?? 0);
  if (!(quote > 0)) return null;
  return Math.ceil(quote * args.usdRate * (1 + args.feeRate + 0.1) * 100) / 100;
}

/** The order-reference group of a position: every order the app sends for it shares this. */
export function refGroupOf(userref: number): number {
  return Math.floor(userref / 1000);
}

function trim(n: number): string {
  return Number(n.toPrecision(8)).toString();
}

export interface PositionAlertInput {
  readonly id: string;
  readonly tempId: number;
  readonly pair: string;
  readonly venue: string;
  readonly unprotected: boolean;
  readonly protectionError: string | null;
  readonly exitFailures: number;
  readonly exitError: string | null;
}

export interface PositionAlert {
  readonly positionId: string;
  readonly tempId: number;
  readonly pair: string;
  readonly kind: "exit_failing" | "unprotected";
  readonly text: string;
}

/** The red-banner lines: exits failing 3+ times in a row, and live positions without a native stop. */
export function positionAlerts(rows: readonly PositionAlertInput[]): PositionAlert[] {
  const out: PositionAlert[] = [];
  for (const r of rows) {
    const v = r.venue === "kraken" ? "Kraken" : r.venue === "robinhood" ? "Robinhood" : r.venue;
    if (r.exitFailures >= EXIT_ALERT_AFTER) {
      out.push({
        positionId: r.id, tempId: r.tempId, pair: r.pair, kind: "exit_failing",
        text: `${r.pair} (TEMP #${r.tempId}): the exit failed ${r.exitFailures} times in a row. ${v} said: ${r.exitError ?? "no reason given"}`,
      });
    }
    if (r.unprotected) {
      out.push({
        positionId: r.id, tempId: r.tempId, pair: r.pair, kind: "unprotected",
        text: `${r.pair} (TEMP #${r.tempId}) is UNPROTECTED: no native stop at ${v}${r.protectionError ? ` (${r.protectionError})` : ""}. The per-minute check still enforces the stop.`,
      });
    }
  }
  return out;
}
