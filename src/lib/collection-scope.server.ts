import { parseFillPayload } from "@/domain/fills";
import { inCollection, type ScopedFill } from "@/domain/collection-performance";

/**
 * The one server-side scope for the public collection chart. Every public
 * line is built from what this returns, so the filter cannot drift.
 */
export async function collectionFills(): Promise<ScopedFill[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { fetchAllPages } = await import("@/lib/paged");
  // Paged: one read stops at 1,000 rows whatever .limit() asks for.
  let fills: { data: { user_id: string; temp_id: number; payload: unknown }[] };
  let links: { data: { user_id: string }[] };
  let hires: { data: { user_id: string; temp_id: number }[] };
  try {
    const [f, l, h] = await Promise.all([
      fetchAllPages((from, to) => supabaseAdmin.from("employment_events").select("user_id,temp_id,payload").eq("type", "fill").order("at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
      fetchAllPages((from, to) => supabaseAdmin.from("wallet_links").select("user_id").order("user_id").range(from, to)),
      fetchAllPages((from, to) => supabaseAdmin.from("employment_events").select("user_id,temp_id").eq("type", "hired").order("at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
    ]);
    fills = { data: f }; links = { data: l }; hires = { data: h };
  } catch {
    throw new Error("Performance data is unavailable right now");
  }
  const linked = new Set((links.data ?? []).map((r) => r.user_id));
  const hired = new Set((hires.data ?? []).map((r) => `${r.user_id}:${r.temp_id}`));
  const out: ScopedFill[] = [];
  for (const r of fills.data ?? []) {
    const row = { userId: r.user_id, tempId: r.temp_id, fill: parseFillPayload((r.payload ?? {}) as Record<string, unknown>) };
    if (inCollection(row, linked, hired)) out.push({ tempId: row.tempId, holder: row.userId, fill: row.fill });
  }
  return out;
}
