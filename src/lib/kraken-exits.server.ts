import { canonicalPair } from "@/domain/kraken";
import type { VenueExitAdapter, VenueResult } from "@/domain/venue";
import { assetPairs, cancelOrderById, closedOrdersSince, ohlcCandles, openOrderIds, placeExitOrder, queryOrder } from "@/lib/kraken.server";
import { refGroupOf } from "@/domain/exit-guard";
import { loadKraken } from "@/lib/kraken-credentials.server";

/**
 * Kraken's exit-engine methods. Called only by `src/lib/positions.server.ts`,
 * which caps every sell at the app-opened remaining quantity.
 */
async function specFor(symbol: string) {
  const id = canonicalPair(symbol)?.id;
  return id ? (await assetPairs()).get(id) ?? null : null;
}

async function tradingKey(userId: string) {
  const stored = await loadKraken(userId);
  if (!stored?.key) return { error: "Kraken is not connected" } as const;
  if (!stored.canTrade) return { error: "the Kraken key cannot create orders" } as const;
  return { key: stored.key } as const;
}

const fail = <T,>(reason: string): VenueResult<T> => ({ ok: false, configured: true, reason });

export const krakenExits: VenueExitAdapter = {
  async ohlc(symbol, intervalMinutes) {
    const spec = await specFor(symbol);
    if (!spec) return fail(`Kraken does not list ${symbol}`);
    return { ok: true, value: await ohlcCandles(spec, intervalMinutes) };
  },
  async placeSell(userId, req) {
    const spec = await specFor(req.symbol);
    if (!spec) return fail(`Kraken does not list ${req.symbol}`);
    const k = await tradingKey(userId);
    if ("error" in k) return fail(k.error as string);
    const placed = await placeExitOrder({ spec, volume: req.volume, ordertype: req.ordertype, price: req.limitPrice, userref: req.clientRef }, k.key);
    return { ok: true, value: { orderId: placed.txid } };
  },
  async placeStop(userId, req) {
    const spec = await specFor(req.symbol);
    if (!spec) return fail(`Kraken does not list ${req.symbol}`);
    if (req.volume < spec.orderMin) return fail(`stop of ${req.volume} is under Kraken's minimum ${spec.orderMin}`);
    const k = await tradingKey(userId);
    if ("error" in k) return fail(k.error as string);
    const placed = req.trailingPct && req.trailingPct > 0
      ? await placeExitOrder({ spec, volume: req.volume, ordertype: "trailing-stop", price: null, trailingPct: req.trailingPct, userref: req.clientRef }, k.key)
      : await placeExitOrder({ spec, volume: req.volume, ordertype: "stop-loss", price: req.stopPrice, userref: req.clientRef }, k.key);
    return { ok: true, value: { orderId: placed.txid } };
  },
  async cancelOrder(userId, orderId) {
    const stored = await loadKraken(userId);
    if (!stored?.key) return fail("Kraken is not connected");
    await cancelOrderById(orderId, stored.key);
    return { ok: true, value: true };
  },
  async openOrders(userId) {
    const stored = await loadKraken(userId);
    if (!stored?.key) return fail("Kraken is not connected");
    return { ok: true, value: [...(await openOrderIds(stored.key))] };
  },
  async sellable(userId, symbol) {
    const spec = await specFor(symbol);
    if (!spec) return fail(`Kraken does not list ${symbol}`);
    const stored = await loadKraken(userId);
    if (!stored?.key) return fail("Kraken is not connected");
    let free: number | null = null;
    try {
      const { readKrakenBook, freeBaseOf } = await import("@/lib/kraken-book.server");
      free = freeBaseOf(await readKrakenBook(stored.key), spec.base);
    } catch {
      free = null;
    }
    return { ok: true, value: { free, lotDecimals: spec.lotDecimals, orderMin: spec.orderMin, costMin: spec.costMin ?? null, base: spec.base } };
  },
  async orderOutcome(userId, orderId) {
    const stored = await loadKraken(userId);
    if (!stored?.key) return fail("Kraken is not connected");
    const o = await queryOrder(orderId, stored.key);
    return { ok: true, value: o ? { status: o.status, volume: o.volume, volumeExecuted: o.volumeExecuted } : null };
  },
  async captureExitFills(userId, tempId, orderId, reason) {
    const stored = await loadKraken(userId);
    if (!stored?.key) return fail("Kraken is not connected");
    const { captureKrakenFills } = await import("@/lib/kraken-fills.server");
    const r = await captureKrakenFills({ userId, tempId, txid: orderId, key: stored.key, exitReason: reason });
    return { ok: true, value: { written: r.written, tradeIds: r.tradeIds } };
  },
  async appSellsSince(userId, symbol, sinceMs, refGroup) {
    const spec = await specFor(symbol);
    if (!spec) return fail(`Kraken does not list ${symbol}`);
    const stored = await loadKraken(userId);
    if (!stored?.key) return fail("Kraken is not connected");
    const closed = await closedOrdersSince(stored.key, Math.floor(sinceMs / 1000) - 60);
    const ids = closed
      .filter((o) => o.type === "sell" && o.volumeExecuted > 0 && o.userref !== null && refGroupOf(o.userref) === refGroup)
      .filter((o) => canonicalPair(o.pair)?.id === spec.canonicalId)
      .map((o) => ({ orderId: o.txid, volumeExecuted: o.volumeExecuted, ordertype: o.ordertype }));
    return { ok: true, value: ids };
  },
};

export async function krakenOrderMin(symbol: string): Promise<number> {
  return (await specFor(symbol))?.orderMin ?? 0;
}
