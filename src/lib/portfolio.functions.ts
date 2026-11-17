import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
import type { VenueLiveBook } from "@/domain/open-trades";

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
  /** Open live positions the app holds on Kraken, from its own records. Null when unread. */
  readonly live: VenueLiveBook | null;
  readonly reason: string;
}

async function readLive(
  supabase: Parameters<typeof import("@/lib/open-trades.server").readOpenTradeRows>[0],
  userId: string,
): Promise<VenueLiveBook | null> {
  try {
    const { readOpenTradeRows } = await import("@/lib/open-trades.server");
    const { venueLiveBook } = await import("@/domain/open-trades");
    const { positions, orders } = await readOpenTradeRows(supabase, userId);
    return venueLiveBook(positions, orders, "kraken");
  } catch {
    return null;
  }
}

export const readKrakenPortfolio = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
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
        live: null,
        reason: "No Kraken account is connected, so there is nothing to show here yet.",
      };
    }
    const { readKrakenBook } = await import("@/lib/kraken-book.server");
    const [book, live] = await Promise.all([
      readKrakenBook(stored.key),
      readLive(context.supabase, context.userId),
    ]);
    if (!book.ok) {
      return {
        connected: true,
        readAtIso,
        cashUsd: null,
        holdings: [],
        totalUsd: null,
        pricedComplete: false,
        openOrders: null,
        live,
        reason: book.error,
      };
    }
    // Read with the balance, in the same pass: no second private call here.
    const openOrders = book.openOrders ?? null;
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
      live,
      reason: book.staleNote
        ? book.staleNote
        : cashNote
          ? `Cash: ${cashNote}.`
          : "Kraken reports no cash on this account.",
    };
  });
