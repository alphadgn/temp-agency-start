import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * The two accounts, read for display. The journal itself is server-written:
 * the browser has no INSERT anywhere near it, so a balance shown here is a
 * fold of entries the server posted, never a number the client supplied.
 */

export interface AccountView {
  readonly mode: "paper" | "live";
  readonly balanceUsd: number;
  readonly reservedUsd: number;
  readonly availableUsd: number;
  readonly feeRate: number;
}

export const readAccounts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<readonly AccountView[]> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { readAccount } = await import("@/lib/account.server");
    const modes = ["paper", "live"] as const;
    const out: AccountView[] = [];
    for (const mode of modes) {
      const state = await readAccount(supabaseAdmin, context.userId, mode);
      out.push({
        mode,
        balanceUsd: state.balance.balanceCents / 100,
        reservedUsd: state.balance.reservedCents / 100,
        availableUsd: state.balance.availableCents / 100,
        feeRate: state.feeRate,
      });
    }
    return out;
  });

/** Paper can start again. Live cannot: that money is not ours to invent. */
export const resetPaper = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AccountView> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { resetPaperAccount } = await import("@/lib/account.server");
    const state = await resetPaperAccount(supabaseAdmin, context.userId);
    return {
      mode: "paper",
      balanceUsd: state.balance.balanceCents / 100,
      reservedUsd: state.balance.reservedCents / 100,
      availableUsd: state.balance.availableCents / 100,
      feeRate: state.feeRate,
    };
  });
