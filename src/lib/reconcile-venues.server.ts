/**
 * Venue order reconciliation that runs without a signed-in caller: the
 * per-minute schedule and the holder's own "check orders" button share it.
 * Placed is never filled: only executions the venue reports become fills.
 */

export interface VenueReconciliation {
  checked: number;
  filled: number;
  resting: number;
  cancelled: number;
  unreadable: number;
  notes: string[];
}

export async function reconcileRobinhoodOrders(
  userId: string,
  rows: readonly Record<string, unknown>[],
): Promise<VenueReconciliation> {
  const out: VenueReconciliation = { checked: 0, filled: 0, resting: 0, cancelled: 0, unreadable: 0, notes: [] };
  if (rows.length === 0) return out;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { captureRobinhoodFills } = await import("@/lib/robinhood.server");

  for (const row of rows) {
    const id = row["id"] as string;
    const orderId = (row["venue_order_id"] ?? row["order_id"]) as string | null;
    const question = ((row["question"] as string) ?? "a Robinhood order").slice(0, 60);
    out.checked += 1;
    if (!orderId) {
      out.unreadable += 1;
      continue;
    }
    let got: Awaited<ReturnType<typeof captureRobinhoodFills>>;
    try {
      got = await captureRobinhoodFills({ userId, tempId: row["temp_id"] as number, orderId });
    } catch (e) {
      out.unreadable += 1;
      await supabaseAdmin
        .from("proposals")
        .update({ last_reconciled_at: new Date().toISOString(), venue_status: "unknown" })
        .eq("id", id);
      out.notes.push(`${question}: Robinhood's answer could not be read (${e instanceof Error ? e.message : "error"}); nothing was changed.`);
      continue;
    }
    const o = got.order;
    if (!o) {
      out.unreadable += 1;
      continue;
    }
    const executed = o.filledQuantity;
    const done = o.state === "filled";
    const ended = o.state === "canceled" || o.state === "failed";
    const next = done ? "filled" : ended ? (executed > 0 ? "filled" : "failed") : "resting";
    if (ended && executed === 0) out.cancelled += 1;
    else if (next === "filled") out.filled += 1;
    else out.resting += 1;
    await supabaseAdmin
      .from("proposals")
      .update({
        state: next,
        venue_status: o.state,
        filled_size: executed,
        avg_fill_cents: o.averagePrice === null ? null : o.averagePrice * 100,
        last_reconciled_at: new Date().toISOString(),
      })
      .eq("id", id);
    if (got.written > 0) out.notes.push(`${question}: ${got.written} new Robinhood fill(s) recorded.`);
  }
  return out;
}

/** Every open live Kraken and Robinhood order for one holder. */
export async function reconcileVenueOrdersFor(userId: string): Promise<VenueReconciliation> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: rows, error } = await supabaseAdmin
    .from("proposals")
    .select("*")
    .eq("user_id", userId)
    .eq("mode", "live")
    .in("venue", ["kraken", "robinhood"])
    .in("state", ["placed", "resting", "unknown", "placing"]);
  if (error) throw new Error(error.message);
  let all = (rows ?? []) as Record<string, unknown>[];
  const { rediscoverVenueOrders } = await import("@/lib/order-recovery.server");
  const recoveryNotes: string[] = [];
  try { await rediscoverVenueOrders(userId, all); } catch { recoveryNotes.push("Venue order rediscovery is incomplete; unmatched sends remain unknown and are never resent."); }
  // Post-only limit entries past their cancel-after time: cancel, log "missed" or keep the partial fill.
  const expiredNotes: string[] = [];
  const due = all.filter((r) => r["venue"] === "kraken" && r["entry_order"] === "limit_post_only" && typeof r["cancel_after_at"] === "string" && Date.parse(r["cancel_after_at"] as string) <= Date.now());
  if (due.length > 0) {
    const { expireMakerEntries } = await import("@/lib/maker-entry.server");
    const done = await expireMakerEntries(userId, due);
    expiredNotes.push(...done.notes);
    all = all.filter((r) => !done.missedIds.includes(String(r["id"])));
  }
  const { reconcileKrakenOrders } = await import("@/lib/reconcile.functions");
  const k = await reconcileKrakenOrders(userId, all.filter((r) => r["venue"] === "kraken"));
  const r = await reconcileRobinhoodOrders(userId, all.filter((r) => r["venue"] === "robinhood"));
  return {
    checked: k.checked + r.checked,
    filled: k.filled + r.filled,
    resting: k.resting + r.resting,
    cancelled: k.cancelled + r.cancelled,
    unreadable: k.unreadable + r.unreadable,
    notes: [...recoveryNotes, ...expiredNotes, ...k.notes, ...r.notes],
  };
}
