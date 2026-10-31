import { canonicalPair } from "@/domain/kraken";
import type { VenueAdapter } from "@/domain/venue";
import { assetPairs, placeSpotOrder, queryOrder, ticker } from "@/lib/kraken.server";
import { loadKraken } from "@/lib/kraken-credentials.server";

/**
 * Kraken behind the shared venue interface. A thin wrapper over the existing
 * modules: behaviour is unchanged, and the desk still uses those modules.
 */
export const krakenAdapter: VenueAdapter = {
  id: "kraken",
  async capability(userId) {
    const stored = await loadKraken(userId);
    return {
      venue: "kraken",
      configured: true,
      connected: stored !== null && stored.key !== null,
      canTrade: stored?.canTrade ?? false,
      paperAvailable: true,
      detail: stored ? `Connected: ${stored.accountLabel}` : "Not connected. PAPER prices from Kraken's public ticker.",
    };
  },
  async quote(symbol) {
    const id = canonicalPair(symbol)?.id;
    const spec = id ? (await assetPairs()).get(id) : undefined;
    if (!spec) return { symbol, bid: null, ask: null, readAt: Date.now() };
    const top = await ticker(spec);
    return { symbol, bid: top.bid, ask: top.ask, readAt: Date.now() };
  },
  async balance(userId) {
    const stored = await loadKraken(userId);
    if (!stored?.key) throw new Error("Kraken is not connected");
    const { readKrakenBook } = await import("@/lib/kraken-book.server");
    const book = await readKrakenBook(stored.key);
    if (!book.ok) throw new Error(book.error);
    return { cashUsd: book.freeCashUsd, totalUsd: book.totalUsd, complete: book.complete };
  },
  async placeOrder(userId, req) {
    const stored = await loadKraken(userId);
    if (!stored?.key || !stored.canTrade) throw new Error("Kraken cannot place orders on this connection");
    const id = canonicalPair(req.symbol)?.id;
    const spec = id ? (await assetPairs()).get(id) : undefined;
    if (!spec) throw new Error("Kraken does not list this pair");
    const placed = await placeSpotOrder(
      { spec, volume: req.volume, limitPrice: req.limitPrice, userref: req.clientRef, accountLabel: stored.accountLabel },
      stored.key,
      (await import("@/lib/trading-state.server")).switchGate(userId),
    );
    return { orderId: placed.txid };
  },
  async orderStatus(userId, orderId) {
    const stored = await loadKraken(userId);
    if (!stored?.key) throw new Error("Kraken is not connected");
    const s = await queryOrder(orderId, stored.key);
    return s && { orderId, status: s.status, volume: s.volume, volumeExecuted: s.volumeExecuted, averagePrice: s.averagePrice, feeQuote: s.feeQuote };
  },
  async fills() {
    // Fills are read per order through orderStatus by the reconcile loop.
    return [];
  },
};
