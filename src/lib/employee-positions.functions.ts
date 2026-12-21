import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { EmployeePosition } from "@/domain/employee-trades";

/** Owner-scoped, read-only history, paged until an empty read, not a display limit. */
export const readEmployeePositions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<EmployeePosition[]> => {
    const out: EmployeePosition[] = [];
    let offset = 0;
    for (;;) {
      const { data, error } = await context.supabase.from("positions")
        .select("id,proposal_id,temp_id,venue,pair,symbol,status,side,opened_qty,remaining_qty,entry_price,stop_price,target_price,realised_usd,protective_order_id,opened_at,closed_at,last_note")
        .eq("user_id", context.userId).eq("mode", "live")
        .in("status", ["pending_entry", "open", "closed"])
        .order("created_at", { ascending: false }).order("id", { ascending: false })
        .range(offset, offset + 499);
      if (error) throw new Error("Your employee trade records could not be read.");
      if (!data?.length) break;
      for (const r of data) out.push({
        id: r.id, proposalId: r.proposal_id, tempId: r.temp_id, venue: r.venue, pair: r.pair,
        asset: r.symbol, status: r.status, side: r.side ?? "long", openedQty: Number(r.opened_qty),
        remainingQty: Number(r.remaining_qty), entry: r.entry_price === null ? null : Number(r.entry_price),
        stop: r.stop_price === null ? null : Number(r.stop_price), target: r.target_price === null ? null : Number(r.target_price),
        realisedUsd: Number(r.realised_usd), protectiveOrder: r.protective_order_id !== null,
        openedAt: r.opened_at, closedAt: r.closed_at, note: r.last_note,
      });
      offset += data.length;
    }
    return out;
  });