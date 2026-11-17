import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";

/**
 * The holder's real money, read for display. There is one book and it is the
 * venue's own: nothing here is invented, and an unreadable balance is shown as
 * unknown rather than as zero.
 */

export interface FundsView {
  readonly venue: "polymarket" | "kraken" | "robinhood";
  readonly connected: boolean;
  readonly balanceUsd: number | null;
  readonly committedUsd: number;
  readonly availableUsd: number | null;
  readonly reason: string;
  /** Cash plus every priced coin, in dollars. */
  readonly totalUsd: number | null;
  readonly staleNote: string | null;
}

export const readFunds = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }): Promise<readonly FundsView[]> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { readVenueFunds } = await import("@/lib/funds.server");
    const venues = ["polymarket", "kraken"] as const;
    // Both venues at once: one slow venue must not hold the other back.
    const read = await Promise.all(
      venues.map((venue) => readVenueFunds(supabaseAdmin, context.userId, venue)),
    );
    return read.map((funds) => ({
      venue: funds.venue,
      connected: funds.connected,
      balanceUsd: funds.balanceUsd,
      committedUsd: funds.committedUsd,
      availableUsd: funds.availableUsd,
      reason: funds.reason,
      totalUsd: funds.totalUsd,
      staleNote: funds.staleNote,
    }));
  });
