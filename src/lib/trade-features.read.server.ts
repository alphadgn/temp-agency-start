import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { ClosedTrade, EntryFeatures, ExitOutcome } from "@/domain/trade-features";

/**
 * Closed trades for one holder: each position's entry snapshot joined to its
 * closing exit. Explicit owner filter on the read, so it is also safe with
 * the service client. Paged: the record is never cut at 1,000 rows.
 */
export async function closedTradesFor(supabase: SupabaseClient<Database>, userId: string): Promise<ClosedTrade[]> {
  const { fetchAllPages } = await import("@/lib/paged");
  const rows = await fetchAllPages((from, to) =>
    supabase
      .from("trade_features")
      .select("position_id,pair,mode,phase,seq,features,outcome")
      .eq("user_id", userId)
      .order("at", { ascending: true })
      .range(from, to),
  );
  const entries = new Map<string, { pair: string; mode: string; features: Partial<EntryFeatures> }>();
  const closes = new Map<string, ExitOutcome>();
  for (const r of rows) {
    if (r.phase === "entry") entries.set(r.position_id, { pair: r.pair, mode: r.mode, features: (r.features ?? {}) as Partial<EntryFeatures> });
    else {
      const o = r.outcome as ExitOutcome | null;
      if (o && o.closed) closes.set(r.position_id, o);
    }
  }
  const out: ClosedTrade[] = [];
  for (const [id, outcome] of closes) {
    const e = entries.get(id);
    if (!e) continue;
    out.push({ pair: e.pair, mode: e.mode, entry: e.features, outcome });
  }
  return out;
}
