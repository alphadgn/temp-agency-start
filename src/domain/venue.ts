/**
 * The shape every trading venue implements. Kraken implements it today;
 * Robinhood implements it and reports "not connected" until a CLI, worker
 * or MCP server is configured. Pure types: no I/O.
 */

export type VenueId = "polymarket" | "kraken" | "robinhood";

export interface VenueCapability {
  readonly venue: VenueId;
  /** Server configuration exists (env vars / transport). */
  readonly configured: boolean;
  /** The holder has stored credentials. */
  readonly connected: boolean;
  readonly canTrade: boolean;
  /** Paper can price against a public quote at this venue. */
  readonly paperAvailable: boolean;
  /** Plain words: what works and what does not. */
  readonly detail: string;
}

export interface VenueQuote {
  readonly symbol: string;
  readonly bid: number | null;
  readonly ask: number | null;
  readonly readAt: number;
}

export interface VenueBalance {
  readonly cashUsd: number | null;
  readonly totalUsd: number | null;
  readonly complete: boolean;
}

export interface VenueOrderRequest {
  readonly symbol: string;
  /** Limit only, no leverage. Sell closes a long; it does not open a short. */
  readonly side: "buy" | "sell";
  readonly volume: number;
  readonly limitPrice: number;
  readonly clientRef: number;
}

export interface VenueOrderStatus {
  readonly orderId: string;
  readonly status: string;
  readonly volume: number;
  readonly volumeExecuted: number;
  readonly averagePrice: number | null;
  readonly feeQuote: number;
}

export interface VenueFill {
  readonly orderId: string;
  readonly at: number;
  readonly volume: number;
  readonly price: number;
  readonly feeQuote: number;
}

export interface VenueAdapter {
  readonly id: VenueId;
  capability(userId: string): Promise<VenueCapability>;
  quote(symbol: string): Promise<VenueQuote>;
  balance(userId: string): Promise<VenueBalance>;
  placeOrder(userId: string, req: VenueOrderRequest): Promise<{ orderId: string }>;
  orderStatus(userId: string, orderId: string): Promise<VenueOrderStatus | null>;
  fills(userId: string, sinceMs: number): Promise<readonly VenueFill[]>;
}

/**
 * Exit-engine methods. Every venue implements them; one that is not set up
 * yet answers `{ ok: false, configured: false, reason }` and trades nothing.
 */
export type VenueResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly configured: boolean; readonly reason: string };

export interface VenueExitOrder {
  readonly symbol: string;
  /** Capped by the caller at the position's remaining app-opened quantity. */
  readonly volume: number;
  readonly ordertype: "limit" | "market";
  readonly limitPrice: number | null;
  readonly clientRef: number;
}

export interface VenueExitAdapter {
  ohlc(symbol: string, intervalMinutes: number): Promise<VenueResult<readonly import("./indicators").Candle[]>>;
  placeSell(userId: string, req: VenueExitOrder): Promise<VenueResult<{ orderId: string }>>;
  /** A native stop-loss at `stopPrice`, or a native trailing stop `trailingPct` below the high when set. */
  placeStop(userId: string, req: { symbol: string; volume: number; stopPrice: number; trailingPct?: number | null; clientRef: number }): Promise<VenueResult<{ orderId: string }>>;
  cancelOrder(userId: string, orderId: string): Promise<VenueResult<true>>;
  openOrders(userId: string): Promise<VenueResult<readonly string[]>>;
  /** Free base balance and venue minimums, for sizing a sell to what the venue really holds. */
  sellable?(userId: string, symbol: string): Promise<VenueResult<VenueSellable>>;
  /** One order's status (e.g. a native stop), null when the venue does not know it. */
  orderOutcome?(userId: string, orderId: string): Promise<VenueResult<{ status: string; volume: number; volumeExecuted: number } | null>>;
  /** Record every execution of one exit order as fills. */
  captureExitFills?(userId: string, tempId: number, orderId: string, reason: import("./push-message").ExitReason): Promise<VenueResult<{ written: number; tradeIds: readonly string[] }>>;
  /** Executed sells this app sent for one position (same reference group) since a time. */
  appSellsSince?(userId: string, symbol: string, sinceMs: number, refGroup: number): Promise<VenueResult<readonly { orderId: string; volumeExecuted: number; ordertype: string }[]>>;
}

export interface VenueSellable {
  /** null = the balance could not be read just now. */
  readonly free: number | null;
  readonly lotDecimals: number;
  readonly orderMin: number;
  readonly costMin: number | null;
  readonly base: string;
}

export function notConfigured<T>(reason: string): VenueResult<T> {
  return { ok: false, configured: false, reason };
}
