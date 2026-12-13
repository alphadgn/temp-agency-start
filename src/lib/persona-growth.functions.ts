import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Persona growth. Super admin only. Evidence counts only. No score is set.
 * Nothing here places a trade.
 */
export const adminPersonaGrowth = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { staffRoleOf } = await import("@/lib/admin.server");
    const { canReadRuleBooks } = await import("@/domain/admin");
    const role = await staffRoleOf(context.supabase as never, context.userId);
    if (!canReadRuleBooks(role)) throw new Error("Not found");
    const { buildPersonaGrowth, personaEvidenceRow } = await import("@/domain/persona-benchmarks");
    const { listLearningRecords } = await import("@/lib/learning-records.server");
    const { retrieveLearning } = await import("@/domain/learning-records");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const evidenceTable = supabaseAdmin as unknown as {
      from(table: string): {
        select(columns: string): {
          order(column: string, options: { ascending: boolean }): {
            limit(count: number): Promise<{ data: { axis?: string; source?: string; observed_at?: string }[] | null; error: { message: string } | null }>;
          };
        };
      };
    };
    const { data, error } = await evidenceTable
      .from("persona_benchmark_evidence")
      .select("axis,source,observed_at")
      .order("observed_at", { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);
    const evidence = (data ?? []).flatMap((row) => {
      const parsed = personaEvidenceRow({
        axis: String(row.axis ?? ""),
        source: String(row.source ?? ""),
        observedAt: String(row.observed_at ?? ""),
      });
      return parsed ? [parsed] : [];
    });
    const records = await listLearningRecords(100);
    return {
      growth: buildPersonaGrowth(evidence, Date.now()),
      learning: {
        working: retrieveLearning(records, "chief_of_staff", "working"),
        episodic: retrieveLearning(records, "researcher", "episodic"),
        semantic: retrieveLearning(records, "chief_of_staff", "semantic"),
      },
    };
  });
