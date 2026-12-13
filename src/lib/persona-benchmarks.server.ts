/**
 * Persona evidence counts for the super-admin growth chart.
 * No scores are stored or returned. Nothing here places an order.
 */
import { buildPersonaGrowth, PERSONA_AXES, type PersonaAxisId, type PersonaEvidence, type PersonaGrowth } from "@/domain/persona-benchmarks";

const AXES = new Set<string>(PERSONA_AXES.map((axis) => axis.id));

export async function readPersonaGrowth(now = Date.now()): Promise<PersonaGrowth> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await (supabaseAdmin as unknown as {
      from(table: string): {
        select(columns: string): { limit(count: number): Promise<{ data: unknown; error: { message: string } | null }> };
      };
    })
      .from("persona_benchmark_evidence")
      .select("axis,recorded_at")
      .limit(500);
    if (error) return buildPersonaGrowth([], now);
    const rows = Array.isArray(data) ? data : [];
    const evidence: PersonaEvidence[] = rows.flatMap((row) => {
      if (!row || typeof row !== "object") return [];
      const record = row as { axis?: unknown; recorded_at?: unknown };
      if (typeof record.axis !== "string" || !AXES.has(record.axis) || typeof record.recorded_at !== "string") return [];
      return [{ axis: record.axis as PersonaAxisId, at: record.recorded_at }];
    });
    return buildPersonaGrowth(evidence, now);
  } catch {
    return buildPersonaGrowth([], now);
  }
}
