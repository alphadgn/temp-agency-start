import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * The holder's real money, read for display. There is one book and it is the
 * venue's own: nothing here is invented, and an unreadable balance is shown as
 * unknown rather than as zero.
 */

export interface FundsView {
  readonly venue: "polymarket" | "kraken";
  readonly connected: boolean;
  readonly balanceUsd: number | null;
  readonly committedUsd: number;
  readonly availableUsd: number | null;
  readonly reason: string;
}

export const readFunds = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<readonly FundsView[]> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { readVenueFunds } = await import("@/lib/funds.server");
    const venues = ["polymarket", "kraken"] as const;
    const out: FundsView[] = [];
    for (const venue of venues) {
      const funds = await readVenueFunds(supabaseAdmin, context.userId, venue);
      out.push({
        venue,
        connected: funds.connected,
        balanceUsd: funds.balanceUsd,
        committedUsd: funds.committedUsd,
        availableUsd: funds.availableUsd,
        reason: funds.reason,
      });
    }
    return out;
  });
