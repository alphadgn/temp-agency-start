/**
 * Open trades, counted from the app's own records: positions the app holds
 * (status "open") and entry orders it placed that are still resting on the
 * venue (proposal state "placed" or "resting"). Live and paper never mix.
 */

export interface OpenPositionRow {
  readonly mode: string;
  readonly venue: string;
  readonly status: string;
  readonly protective_order_id: string | null;
}

export interface RestingOrderRow {
  readonly mode: string;
  readonly venue: string;
}

export interface OpenTradeCounts {
  readonly live: number;
  readonly paper: number;
}

/** Proposal states that mean a buy is on the venue and not yet filled. */
export const RESTING_ORDER_STATES = ["placed", "resting"] as const;

function countMode(
  positions: readonly OpenPositionRow[],
  orders: readonly RestingOrderRow[],
  mode: "live" | "paper",
): number {
  return (
    positions.filter((p) => p.status === "open" && p.mode === mode).length +
    orders.filter((o) => o.mode === mode).length
  );
}

/** Open positions plus resting entry orders, per mode. */
export function openTradeCounts(
  positions: readonly OpenPositionRow[],
  orders: readonly RestingOrderRow[],
): OpenTradeCounts {
  return { live: countMode(positions, orders, "live"), paper: countMode(positions, orders, "paper") };
}

export interface VenueLiveBook {
  /** Open live positions the app holds on this venue. */
  readonly liveTrades: number;
  /** Of those, how many have a native stop resting on the venue. */
  readonly protectiveStops: number;
  /** Live entry orders on this venue still waiting to fill. */
  readonly waitingBuys: number;
}

export function venueLiveBook(
  positions: readonly OpenPositionRow[],
  orders: readonly RestingOrderRow[],
  venue: string,
): VenueLiveBook {
  const open = positions.filter((p) => p.status === "open" && p.mode === "live" && p.venue === venue);
  return {
    liveTrades: open.length,
    protectiveStops: open.filter((p) => p.protective_order_id !== null).length,
    waitingBuys: orders.filter((o) => o.mode === "live" && o.venue === venue).length,
  };
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "{n} protective stop(s) resting on {Venue}", plus waiting buys when there are any. */
export function liveTradesSubline(book: VenueLiveBook, venueName: string): string {
  const stops = `${plural(book.protectiveStops, "protective stop", "protective stops")} resting on ${venueName}`;
  return book.waitingBuys > 0
    ? `${stops}, ${plural(book.waitingBuys, "buy order", "buy orders")} waiting to fill`
    : stops;
}

/** "xxx" plus the last four characters of the wallet address. */
export function maskedWallet(address: string | null): string {
  return address && address.length >= 4 ? `xxx${address.slice(-4)}` : "xxx????";
}

/** The sign-out dialog lines. Null counts mean they could not be read: never shown as 0. */
export function signOutLines(address: string | null, counts: OpenTradeCounts | null): string[] {
  const who = `User ${maskedWallet(address)}`;
  const live = counts
    ? `${who} has ${plural(counts.live, "open live trade", "open live trades")}`
    : `${who}: open live trades could not be read just now`;
  const paper = counts
    ? `${who} has ${plural(counts.paper, "open paper trade", "open paper trades")}`
    : `${who}: open paper trades could not be read just now`;
  return [
    live,
    paper,
    "Signing out does not stop your TEMPs: open trades keep their stops and exits, and the schedule keeps running.",
  ];
}
