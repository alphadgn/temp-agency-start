import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
import type { FillPayload } from "@/domain/fills";
import type { RecordVenue, Reconciliation } from "@/domain/venue-record";

/**
 * The Employment Record, one section per venue: the real balance read from
 * the venue, our fills reconciled with the venue's own trade history, and
 * realised P&L and fees, live and paper apart. Owner-scoped: fills are read
 * as the caller (RLS), venue keys are the caller's own.
 */

export interface VenueBalance {
  /** Total value at the venue (cash plus priced holdings), USD. Null = not read. */
  readonly totalUsd: number | null;
  readonly cashUsd: number | null;
  readonly complete: boolean;
  /** Plain words: "read from Kraken Balance", "not connected", or the venue's error. */
  readonly note: string;
  readonly readAtMs: number | null;
}

export interface VenueSection {
  readonly venue: RecordVenue;
  readonly connected: boolean;
  readonly balance: VenueBalance;
  readonly reconciliation: Reconciliation;
  /** What the history check covered, in words, with its read time. */
  readonly historyNote: string;
  readonly historyReadAtMs: number | null;
  readonly totals: { readonly live: import("@/domain/venue-record").ModeTotals; readonly paper: import("@/domain/venue-record").ModeTotals };
}

const HISTORY_DAYS = 30;
const errText = (e: unknown) => (e instanceof Error ? e.message : "no answer");

export const readVenueRecord = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }): Promise<{ sections: VenueSection[]; readAtMs: number }> => {
    const { parseFillPayload } = await import("@/domain/fills");
    const { reconcileFills, venueFillTotals } = await import("@/domain/venue-record");
    const { data: rows, error } = await context.supabase
      .from("employment_events")
      .select("payload")
      .eq("type", "fill")
      .order("at", { ascending: false })
      .limit(2000);
    if (error) throw new Error(error.message);
    const fills = (rows ?? [])
      .map((r) => parseFillPayload((r.payload ?? {}) as Record<string, unknown>))
      .filter((f): f is FillPayload => f !== null);
    const sinceMs = Date.now() - HISTORY_DAYS * 86_400_000;

    // Kraken: Balance (shared reader) and TradesHistory.
    const kraken = await (async (): Promise<VenueSection> => {
      const { loadKraken } = await import("@/lib/kraken-credentials.server");
      const stored = await loadKraken(context.userId).catch(() => null);
      const totals = venueFillTotals(fills, "kraken");
      if (!stored?.key) {
        return {
          venue: "kraken", connected: false,
          balance: { totalUsd: null, cashUsd: null, complete: false, note: "not connected", readAtMs: null },
          reconciliation: reconcileFills({ fills, venue: "kraken", venueTrades: null, sinceMs, appOrderIds: new Set() }),
          historyNote: "Kraken is not connected, so its trade history was not read.", historyReadAtMs: null, totals,
        };
      }
      let balance: VenueBalance;
      try {
        const { readKrakenBook } = await import("@/lib/kraken-book.server");
        const book = await readKrakenBook(stored.key);
        balance = book.ok
          ? { totalUsd: book.totalUsd, cashUsd: book.freeCashUsd + book.heldCashUsd, complete: book.complete, note: book.staleNote ? `read from Kraken Balance (${book.staleNote})` : "read from Kraken Balance", readAtMs: book.readAtMs ?? null }
          : { totalUsd: null, cashUsd: null, complete: false, note: `Kraken refused the balance read: ${book.error}`, readAtMs: null };
      } catch (e) {
        balance = { totalUsd: null, cashUsd: null, complete: false, note: `Kraken balance could not be read: ${errText(e)}`, readAtMs: null };
      }
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: props } = await supabaseAdmin.from("proposals").select("venue_order_id").eq("user_id", context.userId).eq("venue", "kraken").not("venue_order_id", "is", null).limit(2000);
      const { data: stops } = await supabaseAdmin.from("positions").select("protective_order_id").eq("user_id", context.userId).eq("venue", "kraken").not("protective_order_id", "is", null).limit(2000);
      const appOrderIds = new Set<string>([...(props ?? []).map((p) => p.venue_order_id as string), ...(stops ?? []).map((p) => p.protective_order_id as string)]);
      try {
        const { tradesHistorySince } = await import("@/lib/kraken.server");
        const trades = await tradesHistorySince(stored.key, sinceMs / 1000);
        return {
          venue: "kraken", connected: true, balance,
          reconciliation: reconcileFills({ fills, venue: "kraken", venueTrades: trades, sinceMs, appOrderIds }),
          historyNote: `Compared with Kraken TradesHistory for the last ${HISTORY_DAYS} days (${trades.length} trade${trades.length === 1 ? "" : "s"} on the account).`,
          historyReadAtMs: Date.now(), totals,
        };
      } catch (e) {
        return {
          venue: "kraken", connected: true, balance,
          reconciliation: reconcileFills({ fills, venue: "kraken", venueTrades: null, sinceMs, appOrderIds }),
          historyNote: `Kraken trade history could not be read: ${errText(e)}. The key needs "Query Closed Orders & Trades".`,
          historyReadAtMs: null, totals,
        };
      }
    })();

    // Kalshi: portfolio balance. The app has never placed a Kalshi order, so there is no venue history to compare.
    const kalshi = await (async (): Promise<VenueSection> => {
      const totals = venueFillTotals(fills, "kalshi");
      const reconciliation = reconcileFills({ fills, venue: "kalshi", venueTrades: null, sinceMs, appOrderIds: new Set() });
      const historyNote = "The app has placed no Kalshi orders (there is no Kalshi order path), so there is no Kalshi fill history to compare.";
      const { loadKalshi } = await import("@/lib/kalshi-credentials.server");
      const stored = await loadKalshi(context.userId).catch(() => null);
      if (!stored) return { venue: "kalshi", connected: false, balance: { totalUsd: null, cashUsd: null, complete: false, note: "not connected", readAtMs: null }, reconciliation, historyNote, historyReadAtMs: null, totals };
      try {
        const { kalshiBalance } = await import("@/lib/kalshi-api.server");
        const b = await kalshiBalance(stored.key);
        return {
          venue: "kalshi", connected: true,
          balance: { totalUsd: b.portfolioUsd === null ? b.balanceUsd : b.balanceUsd + b.portfolioUsd, cashUsd: b.balanceUsd, complete: b.portfolioUsd !== null, note: b.portfolioUsd === null ? "read from Kalshi portfolio balance (positions value not stated)" : "read from Kalshi portfolio balance", readAtMs: Date.now() },
          reconciliation, historyNote, historyReadAtMs: null, totals,
        };
      } catch (e) {
        return { venue: "kalshi", connected: true, balance: { totalUsd: null, cashUsd: null, complete: false, note: `Kalshi balance could not be read: ${errText(e)}`, readAtMs: null }, reconciliation, historyNote, historyReadAtMs: null, totals };
      }
    })();

    // Robinhood: a balance only with the holder's key; never a made-up number.
    const robinhood = await (async (): Promise<VenueSection> => {
      const totals = venueFillTotals(fills, "robinhood");
      const reconciliation = reconcileFills({ fills, venue: "robinhood", venueTrades: null, sinceMs, appOrderIds: new Set() });
      const { loadRobinhood } = await import("@/lib/robinhood-credentials.server");
      const stored = await loadRobinhood(context.userId).catch(() => null);
      if (!stored?.key) return { venue: "robinhood", connected: false, balance: { totalUsd: null, cashUsd: null, complete: false, note: "not connected", readAtMs: null }, reconciliation, historyNote: "Robinhood is not connected, so its order history was not read.", historyReadAtMs: null, totals };
      try {
        const { robinhoodAdapter } = await import("@/lib/robinhood.server");
        const b = await robinhoodAdapter.balance(context.userId);
        return { venue: "robinhood", connected: true, balance: { totalUsd: b.totalUsd, cashUsd: b.cashUsd, complete: b.complete, note: "read from Robinhood account and holdings", readAtMs: Date.now() }, reconciliation, historyNote: "Robinhood order history is reconciled each minute on My Desk; fills here are the app's record.", historyReadAtMs: null, totals };
      } catch (e) {
        return { venue: "robinhood", connected: true, balance: { totalUsd: null, cashUsd: null, complete: false, note: `Robinhood balance could not be read: ${errText(e)}`, readAtMs: null }, reconciliation, historyNote: "Robinhood could not be read.", historyReadAtMs: null, totals };
      }
    })();

    return { sections: [kraken, robinhood, kalshi], readAtMs: Date.now() };
  });
