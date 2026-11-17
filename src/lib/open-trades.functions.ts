import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
import { openTradeCounts, type OpenTradeCounts } from "@/domain/open-trades";

/** The signed-in holder's own open live and paper trades, for the sign-out dialog. */
export const readOpenTradeCounts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }): Promise<OpenTradeCounts> => {
    const { readOpenTradeRows } = await import("@/lib/open-trades.server");
    const { positions, orders } = await readOpenTradeRows(context.supabase, context.userId);
    return openTradeCounts(positions, orders);
  });
