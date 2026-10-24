import type { KrakenKey } from "@/lib/kraken.server";
import { recordFills, type NewFill } from "@/lib/fills.server";

const USD_QUOTES = ["USD", "ZUSD", "USDC", "USDT"];

/** Quote currency of a Kraken pair name, when it is a dollar quote. */
function usdQuote(pair: string): boolean {
  return USD_QUOTES.some((q) => pair.toUpperCase().endsWith(q));
}

/**
 * Read every trade Kraken reports for one order and record each as a `fill`
 * event for the owning TEMP. Amounts are Kraken's own: cost (price x volume)
 * and fee. Non-dollar quotes are not converted at a guess; they are skipped
 * and reported back.
 */
export async function captureKrakenFills(args: {
  userId: string;
  tempId: number;
  txid: string;
  key: KrakenKey;
  /** Why the app sold, when this order was an exit: named in the phone notification. */
  exitReason?: import("@/domain/push-message").ExitReason;
}): Promise<{ written: number; skipped: number; tradeIds: string[] }> {
  const { orderTrades } = await import("@/lib/kraken.server");
  const trades = await orderTrades(args.txid, args.key);
  const fills: NewFill[] = [];
  let skipped = 0;
  for (const t of trades) {
    if (!usdQuote(t.pair) || !(t.volume > 0)) {
      skipped += 1;
      continue;
    }
    fills.push({
      mode: "live",
      venue: "kraken",
      symbol: t.pair,
      side: t.side,
      size: t.volume,
      price: t.price,
      notionalUsd: t.cost,
      feeUsd: t.fee,
      orderId: t.orderId,
      tradeId: t.tradeId,
      filledAt: new Date(t.timeMs).toISOString(),
    });
  }
  const written = await recordFills(args.userId, args.tempId, fills, { exitReason: args.exitReason ?? null });
  return { written, skipped, tradeIds: fills.map((f) => f.tradeId) };
}
