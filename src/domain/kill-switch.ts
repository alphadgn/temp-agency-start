/**
 * The holder's kill switch, pure parts. Pause and Stop are the same switch the
 * trading bar uses (`profiles.trading_state`); the floating Kill switch button
 * calls the same server path. Nothing here reads a clock or the network.
 */

export type TradingState = "running" | "paused" | "stopped";

/** Where a placed/resting order must be cancelled when the holder presses Stop. */
export type CancelRoute = "kraken" | "robinhood" | "polymarket" | "none" | "unsupported";

/**
 * The venue a proposal's open order lives at. Paper rows never reach a venue,
 * so there is nothing to cancel. Old prediction-market rows carry no venue.
 */
export function cancelRouteOf(row: { readonly venue: string | null; readonly mode?: string | null }): CancelRoute {
  if (row.mode === "paper") return "none";
  if (row.venue === "kraken") return "kraken";
  if (row.venue === "robinhood") return "robinhood";
  if (row.venue === null || row.venue === "polymarket") return "polymarket";
  return "unsupported";
}

/** Whether a state lets the desks propose or place a new trade. Exits are never gated by this. */
export function allowsNewTrades(state: TradingState): boolean {
  return state === "running";
}

export type StateChangeSource = "kill_switch" | "trading_bar";

/** The one line written to the record and the notification for a state change. */
export function stateChangeDetail(args: {
  readonly state: TradingState;
  readonly via: StateChangeSource;
  readonly expired: number;
  readonly cancelled: number;
  readonly cancelFailures: readonly string[];
}): string {
  const who = args.via === "kill_switch" ? "Kill switch" : "Trading bar";
  const head =
    args.state === "stopped"
      ? `${who}: trading stopped. No new trades; open orders this app placed were sent for cancellation.`
      : args.state === "paused"
        ? `${who}: trading paused. No new trades; open orders stay open.`
        : `${who}: trading resumed.`;
  const parts = [head];
  if (args.expired > 0) parts.push(`${args.expired} waiting proposal(s) expired.`);
  if (args.state === "stopped") parts.push(`${args.cancelled} open order(s) cancelled.`);
  if (args.cancelFailures.length > 0) parts.push(`Not cancelled: ${args.cancelFailures.join("; ")}`);
  return parts.join(" ");
}

/**
 * Thrown by the last-moment gate, read inside each venue's send function
 * immediately before the order request leaves (after Kraken's validate=true
 * pre-check). Callers turn it into "no order was sent".
 */
export class TradingHaltedError extends Error {
  readonly state: TradingState;
  constructor(state: TradingState) {
    super(`Trading is ${state}: the order was not sent`);
    this.name = "TradingHaltedError";
    this.state = state;
  }
}

export function isTradingHalted(err: unknown): err is TradingHaltedError {
  return err instanceof TradingHaltedError || (err instanceof Error && err.name === "TradingHaltedError");
}

/** The database guard's refusal (trigger proposals_placed_requires_running). */
export function isHaltedWrite(err: { readonly message?: string } | null | undefined): boolean {
  return !!err && typeof err.message === "string" && err.message.includes("trading_halted");
}

/** A function a venue send calls immediately before the request leaves. */
export type BeforeSend = () => Promise<void>;
