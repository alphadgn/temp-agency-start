import { parseFillPayload } from "@/domain/fills";
import { inCollection, type ScopedFill } from "@/domain/collection-performance";

/**
 * The one server-side scope for the public collection chart. Every public
 * line is built from what this returns, so the filter cannot drift.
 */
export async function collectionFills(): Promise<ScopedFill[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const [fills, links, hires] = await Promise.all([
    supabaseAdmin.from("employment_events").select("user_id,temp_id,payload").eq("type", "fill").order("at", { ascending: true }).limit(50_000),
    supabaseAdmin.from("wallet_links").select("user_id").limit(50_000),
    supabaseAdmin.from("employment_events").select("user_id,temp_id").eq("type", "hired").limit(50_000),
  ]);
  if (fills.error || links.error || hires.error) throw new Error("Performance data is unavailable right now");
  const linked = new Set((links.data ?? []).map((r) => r.user_id));
  const hired = new Set((hires.data ?? []).map((r) => `${r.user_id}:${r.temp_id}`));
  const out: ScopedFill[] = [];
  for (const r of fills.data ?? []) {
    const row = { userId: r.user_id, tempId: r.temp_id, fill: parseFillPayload((r.payload ?? {}) as Record<string, unknown>) };
    if (inCollection(row, linked, hired)) out.push({ tempId: row.tempId, holder: row.userId, fill: row.fill });
  }
  return out;
}
