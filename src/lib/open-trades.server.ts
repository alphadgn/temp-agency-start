import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import {
  RESTING_ORDER_STATES,
  type OpenPositionRow,
  type RestingOrderRow,
} from "@/domain/open-trades";

/**
 * The holder's open positions and resting entry orders, read as the holder
 * (RLS applies). Throws on a failed read so callers never show 0 for unknown.
 */
export async function readOpenTradeRows(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<{ positions: OpenPositionRow[]; orders: RestingOrderRow[] }> {
  const [pos, ord] = await Promise.all([
    supabase
      .from("positions")
      .select("mode,venue,status,protective_order_id")
      .eq("user_id", userId)
      .eq("status", "open")
      .limit(5000),
    supabase
      .from("proposals")
      .select("mode,venue")
      .eq("user_id", userId)
      .in("state", [...RESTING_ORDER_STATES])
      .limit(5000),
  ]);
  if (pos.error) throw new Error(pos.error.message);
  if (ord.error) throw new Error(ord.error.message);
  return { positions: pos.data ?? [], orders: ord.data ?? [] };
}
