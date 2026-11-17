import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
import type { ClosedTrade, WhatsWorking } from "@/domain/trade-features";

/**
 * The holder's own closed trades, joined entry snapshot to final exit, as
 * win rate and average P&L by bucket. RLS scopes the read to the caller.
 */
export const readWhatsWorking = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }): Promise<WhatsWorking & { readonly paperTrades: number; readonly liveTrades: number }> => {
    const { closedTradesFor } = await import("@/lib/trade-features.read.server");
    const { whatsWorking } = await import("@/domain/trade-features");
    const trades = await closedTradesFor(context.supabase, context.userId);
    return {
      ...whatsWorking(trades),
      paperTrades: trades.filter((t) => t.mode === "paper").length,
      liveTrades: trades.filter((t) => t.mode === "live").length,
    };
  });

export type { ClosedTrade };
