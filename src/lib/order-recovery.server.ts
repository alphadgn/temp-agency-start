import { recoverKrakenOrderId, recoverRobinhoodOrderId } from "@/domain/order-recovery";
/** Bounded read-only venue rediscovery; no match never means no order and never permits a resend. */
export async function rediscoverVenueOrders(userId: string, rows: readonly Record<string, unknown>[]): Promise<void> {
  const missing = rows.filter((r) => !r["venue_order_id"] && !r["order_id"] && ["unknown", "placing"].includes(String(r["state"])));
  if (!missing.length) return;
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const link = async (row: Record<string, unknown>, orderId: string | null) => {
    if (!orderId) return;
    const { data, error } = await db.from("proposals").update({ order_id: orderId, venue_order_id: orderId })
      .eq("user_id", userId).eq("id", String(row["id"])).is("order_id", null).is("venue_order_id", null).select("id");
    if (error) throw new Error(error.message);
    if (data?.length) { row["order_id"] = orderId; row["venue_order_id"] = orderId; }
  };
  const krakenRows = missing.filter((r) => r["venue"] === "kraken");
  if (krakenRows.length) {
    const { loadKraken } = await import("@/lib/kraken-credentials.server");
    const account = await loadKraken(userId);
    if (account?.key) {
      const { openOrdersDetailed, closedOrdersSince } = await import("@/lib/kraken.server");
      const times = krakenRows.map((r) => Date.parse(String(r["decided_at"] ?? r["created_at"]))).filter(Number.isFinite);
      if (times.length) {
        const [open, closed, refs] = await Promise.all([
          openOrdersDetailed(account.key), closedOrdersSince(account.key, Math.floor(Math.min(...times) / 1000) - 60),
          db.from("proposals").select("id,userref", { count: "exact" }).eq("user_id", userId).eq("mode", "live").eq("venue", "kraken"),
        ]);
        if (refs.error || refs.count === null || refs.count > (refs.data?.length ?? 0)) throw new Error("App recovery references could not be completely read");
        const orders = [...open.map((o) => ({ id: o.txid, userref: o.userref, pair: o.pair, side: o.side })),
          ...closed.map((o) => ({ id: o.txid, userref: o.userref, pair: o.pair, side: o.type }))];
        for (const row of krakenRows) await link(row, recoverKrakenOrderId({ userref: typeof row["userref"] === "number" ? row["userref"] : null,
          pair: typeof row["pair"] === "string" ? row["pair"] : null }, orders,
          (refs.data ?? []).filter((r) => r.id !== row["id"]).map((r) => r.userref)));
      }
    }
  }
  const robinhoodRows = missing.filter((r) => r["venue"] === "robinhood");
  if (robinhoodRows.length) {
    const { loadRobinhood } = await import("@/lib/robinhood-credentials.server");
    const { listRecoveryOrders } = await import("@/lib/robinhood-api.server");
    const account = await loadRobinhood(userId);
    if (account) {
      const orders = await listRecoveryOrders(account.key);
      for (const row of robinhoodRows) await link(row, recoverRobinhoodOrderId({ id: String(row["id"]),
        symbol: typeof row["symbol"] === "string" ? row["symbol"] : typeof row["pair"] === "string" ? row["pair"] : null }, orders));
    }
  }
}
