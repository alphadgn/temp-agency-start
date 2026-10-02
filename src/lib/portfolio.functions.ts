import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * The Kraken book as Kraken itself reports it: cash, every coin held, and what
 * each one would fetch if sold right now. Nothing is assumed. A holding with no
 * readable price is listed as unpriced and left out of the total.
 */

export interface HoldingView {
  /** The asset as Kraken names it, tidied: XXBT becomes XBT. */
  readonly asset: string;
  readonly amount: number;
  /** Sellable bid price in dollars, or null when no price could be read. */
  readonly bidUsd: number | null;
  readonly valueUsd: number | null;
  readonly reason: string;
}

export interface KrakenPortfolio {
  readonly connected: boolean;
  readonly readAtIso: string;
  readonly cashUsd: number | null;
  readonly holdings: readonly HoldingView[];
  /** Cash plus every priced holding. Null when cash itself is unknown. */
  readonly totalUsd: number | null;
  readonly pricedComplete: boolean;
  readonly openOrders: number | null;
  readonly reason: string;
}

export const readKrakenPortfolio = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<KrakenPortfolio> => {
    const readAtIso = new Date().toISOString();
    const { loadKraken } = await import("@/lib/kraken-credentials.server");
    const stored = await loadKraken(context.userId);
    if (!stored || !stored.key) {
      return {
        connected: false,
        readAtIso,
        cashUsd: null,
        holdings: [],
        totalUsd: null,
        pricedComplete: false,
        openOrders: null,
        reason: "No Kraken account is connected, so there is nothing to show here yet.",
      };
    }
    const { readKrakenBook } = await import("@/lib/kraken-book.server");
    const { openOrderIds } = await import("@/lib/kraken.server");
    const book = await readKrakenBook(stored.key);
    if (!book.ok) {
      return {
        connected: true,
        readAtIso,
        cashUsd: null,
        holdings: [],
        totalUsd: null,
        pricedComplete: false,
        openOrders: null,
        reason: book.error,
      };
    }
    let openOrders: number | null = null;
    try {
      if (!book.staleNote) openOrders = (await openOrderIds(stored.key)).size;
    } catch {
      openOrders = null;
    }
    const cashNote = book.cash
      .map(
        (c) =>
          `${c.asset} ${c.balance.toFixed(2)}${c.held > 0 ? ` (${c.held.toFixed(2)} held for orders)` : ""}`,
      )
      .join(", ");
    return {
      connected: true,
      readAtIso: book.readAtMs ? new Date(book.readAtMs).toISOString() : readAtIso,
      cashUsd: book.freeCashUsd + book.heldCashUsd,
      holdings: book.coins.map((c) => ({
        asset: c.asset,
        amount: c.amount,
        bidUsd: c.bidUsd,
        valueUsd: c.valueUsd,
        reason: c.reason,
      })),
      totalUsd: book.totalUsd,
      pricedComplete: book.complete,
      openOrders,
      reason: book.staleNote
        ? book.staleNote
        : cashNote
          ? `Cash: ${cashNote}.`
          : "Kraken reports no cash on this account.",
    };
  });
