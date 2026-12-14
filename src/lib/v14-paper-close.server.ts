import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { paperCloseCredit } from "@/domain/paper-close-credit";

/** V14-only close adapter. Legacy paper positions must keep their original closer until cutover. */
export async function closeV14PaperTrade(input: {
  db: SupabaseClient<Database>; userId: string; tradeId: string;
  price: number | null; fee: number | null;
}): Promise<{ closed: boolean; points: number }> {
  const trade = await input.db.from("account_trades").select("id,pool,research,quantity,closed_at")
    .eq("id", input.tradeId).eq("user_id", input.userId).eq("research", false).eq("pool", "paper").single();
  if (trade.error) throw new Error("The paper trade could not be read.");
  if (trade.data.closed_at !== null) return { closed: false, points: 0 };
  const credit = paperCloseCredit({ pool: "paper", previouslyClosed: false, closing: true,
    quantity: trade.data.quantity, exitPrice: input.price, exitFee: input.fee });
  if (credit === null || input.price === null || input.fee === null) throw new Error("A real closing price and a known non-negative fee are required.");
  // Only this atomic procedure closes and credits. Never issue a second balance update here.
  const result = await input.db.rpc("v14_close_trade", { p_trade: input.tradeId, p_price: input.price, p_fee: input.fee });
  if (result.error) throw new Error("The paper close was refused; cash and trade state are unchanged.");
  return { closed: true, points: result.data };
}
