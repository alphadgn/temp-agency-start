import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { personaGrowthChart, type PersonaGrowthChart } from "@/domain/persona-benchmark";

/**
 * Persona growth chart. Super admin only. Scores stay null. Evidence is
 * counted from stored rows. This does not read the promotion benchmark and
 * does not place a trade.
 */
export const adminPersonaGrowth = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PersonaGrowthChart> => {
    const { staffRoleOf } = await import("@/lib/admin.server");
    const { canReadRuleBooks } = await import("@/domain/admin");
    const role = await staffRoleOf(context.supabase as never, context.userId);
    if (!canReadRuleBooks(role)) throw new Error("Not found");
    const { readPersonaEvidence } = await import("@/lib/learning-memory.server");
    const evidence = await readPersonaEvidence().catch(() => []);
    return personaGrowthChart(evidence, Date.now());
  });
