/**
 * Persona evidence counts for the super-admin growth chart.
 * No scores are stored or returned. Nothing here places an order.
 */
import { buildPersonaGrowth, dedupePersonaEvidence, PERSONA_AXES, type PersonaAxisId, type PersonaEvidence, type PersonaGrowth } from "@/domain/persona-benchmarks";

type DbError = { message: string; code?: string } | null;

export async function recordPersonaEvidence(rows: readonly PersonaEvidence[], note: string): Promise<void> {
  const unique = dedupePersonaEvidence(rows);
  if (unique.length === 0) return;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const client = supabaseAdmin as unknown as {
    from(table: string): {
      upsert(
        values: Record<string, unknown>[],
        options: { onConflict: string; ignoreDuplicates: boolean },
      ): { select(columns: string): Promise<{ error: DbError }> };
    };
  };
  const { error } = await client
    .from("persona_benchmark_evidence")
    .upsert(
      unique.map((row) => ({
        axis: row.axis,
        note: (row.note ?? note).slice(0, 500),
        recorded_at: row.at,
        event_key: row.eventKey,
      })),
      { onConflict: "axis,event_key", ignoreDuplicates: true },
    )
    .select("id");
  if (error && error.code !== "23505") throw new Error(error.message);
}

const AXES = new Set<string>(PERSONA_AXES.map((axis) => axis.id));

export async function readPersonaGrowth(now = Date.now()): Promise<PersonaGrowth> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await (supabaseAdmin as unknown as {
      from(table: string): {
        select(columns: string): {
          order(column: string, options: { ascending: boolean }): {
            limit(count: number): Promise<{ data: unknown; error: { message: string } | null }>;
          };
        };
      };
    })
      .from("persona_benchmark_evidence")
      .select("axis,recorded_at")
      .order("recorded_at", { ascending: true })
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
