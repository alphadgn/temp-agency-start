import type { VenueAdapter, VenueCapability, VenueOrderRequest } from "@/domain/venue";
import { executionsToFills } from "@/domain/robinhood";

/**
 * Robinhood venue adapter, same interface as Kraken (`src/domain/venue.ts`).
 * Talks to the official Crypto Trading API with the holder's own key, or
 * through an operator's worker / MCP server (see robinhood-api.server.ts).
 * Nothing here fakes a quote, a balance or a fill.
 */

export const ROBINHOOD_NOT_CONNECTED = "Robinhood is not connected";

export interface RobinhoodTransport {
  readonly kind: "agent" | "mcp" | "direct";
  readonly url: string | null;
}

/** The direct API is always available; a worker or MCP server is optional. */
export function robinhoodTransport(): RobinhoodTransport {
  const agent = process.env["ROBINHOOD_AGENT_URL"];
  if (agent) return { kind: "agent", url: agent };
  const mcp = process.env["ROBINHOOD_MCP_URL"];
  if (mcp) return { kind: "mcp", url: mcp };
  return { kind: "direct", url: null };
}

async function keyFor(userId: string) {
  const { loadRobinhood } = await import("@/lib/robinhood-credentials.server");
  const stored = await loadRobinhood(userId);
  if (!stored?.key && robinhoodTransport().kind === "direct") throw new Error(`${ROBINHOOD_NOT_CONNECTED}: no key is stored.`);
  return stored?.key ?? null;
}

export const robinhoodAdapter: VenueAdapter = {
  id: "robinhood",

  async capability(userId: string): Promise<VenueCapability> {
    const { loadRobinhood } = await import("@/lib/robinhood-credentials.server");
    let stored = null;
    try {
      stored = await loadRobinhood(userId);
    } catch {
      stored = null;
    }
    const t = robinhoodTransport();
    return {
      venue: "robinhood",
      configured: true,
      connected: stored !== null,
      canTrade: stored?.canTrade === true,
      paperAvailable: false,
      detail:
        stored === null
          ? "Not connected. Paste your Robinhood Crypto API key and private key to connect."
          : `Connected: ${stored.accountLabel}${t.kind === "direct" ? "" : ` (calls routed through the ${t.kind === "agent" ? "worker" : "MCP server"})`}.`,
    };
  },

  async quote(symbol: string) {
    throw new Error(`Robinhood quotes need a holder key; use quoteFor(userId, "${symbol}")`);
  },

  async balance(userId: string) {
    const { getAccount, getHoldings, bestBidAsk } = await import("@/lib/robinhood-api.server");
    const key = await keyFor(userId);
    const account = await getAccount(key);
    const holdings = await getHoldings(key);
    const tops = await bestBidAsk(key, holdings.map((h) => `${h.asset}-USD`));
    let coins = 0;
    let complete = account.buyingPowerUsd !== null;
    for (const h of holdings) {
      const bid = tops.find((t) => t.symbol === `${h.asset}-USD`)?.bid ?? null;
      if (bid === null) complete = false;
      else coins += bid * h.quantity;
    }
    return {
      cashUsd: account.buyingPowerUsd,
      totalUsd: account.buyingPowerUsd === null ? null : account.buyingPowerUsd + coins,
      complete,
    };
  },

  async placeOrder(userId: string, req: VenueOrderRequest) {
    // The 15-step gate runs in confirmCore and in Robinhood Agentic equity execution.
    // Importing it here would cycle through the funds reader back into this adapter.
    const { placeLimitOrder } = await import("@/lib/robinhood-api.server");
    const o = await placeLimitOrder(await keyFor(userId), {
      clientOrderId: crypto.randomUUID(),
      symbol: req.symbol,
      quantity: req.volume,
      limitPrice: req.limitPrice,
      side: req.side,
    }, (await import("@/lib/trading-state.server")).switchGate(userId));
    return { orderId: o.id };
  },

  async orderStatus(userId: string, orderId: string) {
    const { getOrder } = await import("@/lib/robinhood-api.server");
    const o = await getOrder(await keyFor(userId), orderId);
    if (!o) return null;
    const fills = executionsToFills(o);
    return {
      orderId: o.id,
      status: o.state,
      volume: o.filledQuantity,
      volumeExecuted: o.filledQuantity,
      averagePrice: o.averagePrice,
      feeQuote: fills.reduce((s, f) => s + f.feeUsd, 0),
    };
  },

  async fills() {
    // Fills are read per order (getOrder executions) in captureRobinhoodFills.
    return [];
  },
};

/** Live Robinhood ask/bid for one symbol with the holder's key. */
export async function quoteFor(userId: string, symbol: string) {
  const { bestBidAsk } = await import("@/lib/robinhood-api.server");
  const top = (await bestBidAsk(await keyFor(userId), [symbol]))[0];
  return { bid: top?.bid ?? null, ask: top?.ask ?? null, readAt: Date.now() };
}

/** Record every execution Robinhood reports for one order as a `fill` event. */
export async function captureRobinhoodFills(args: { userId: string; tempId: number; orderId: string }) {
  const { getOrder } = await import("@/lib/robinhood-api.server");
  const { recordFills } = await import("@/lib/fills.server");
  const order = await getOrder(await keyFor(args.userId), args.orderId);
  if (!order) return { order: null, written: 0 };
  const fills = executionsToFills(order).map((f) => ({ mode: "live" as const, venue: "robinhood", ...f }));
  const written = await recordFills(args.userId, args.tempId, fills);
  return { order, written };
}
