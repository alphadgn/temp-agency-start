import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { growthChart, type PersonaAxisId, type PersonaEvidence } from "@/domain/persona-growth";

/**
 * Persona growth chart. Super admin only. Reads evidence rows and does not
 * score them. Does not place a trade and does not read the promotion benchmark.
 */
export const adminPersonaGrowth = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { staffRoleOf } = await import("@/lib/admin.server");
    const { canReadRuleBooks } = await import("@/domain/admin");
    const role = await staffRoleOf(context.supabase as never, context.userId);
    if (!canReadRuleBooks(role)) throw new Error("Not found");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as {
      from(table: string): {
        select(columns: string): {
          order(column: string, options: { ascending: boolean }): {
            limit(count: number): Promise<{ data: { axis: string; observed_at: string; supported: boolean }[] | null; error: { message: string } | null }>;
          };
        };
      };
    };
    const { data, error } = await db
      .from("persona_evidence")
      .select("axis,observed_at,supported")
      .order("observed_at", { ascending: false })
      .limit(2000);
    if (error) throw new Error(error.message);
    const axes = new Set(["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9"]);
    const evidence: PersonaEvidence[] = (data ?? []).flatMap((row) => {
      const axis = row.axis;
      if (typeof axis !== "string" || !axes.has(axis)) return [];
      return [{
        axis: axis as PersonaAxisId,
        at: row.observed_at,
        supported: row.supported === true,
      }];
    });
    return { windows: growthChart(Date.now(), evidence), separateFromPromotionBenchmark: true as const };
  });
