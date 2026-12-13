import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Persona growth chart. Super admin only. Counts evidence. Sets no score and places nothing. */
export const adminPersonaBenchmarks = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { staffRoleOf } = await import("@/lib/admin.server");
    const { canReadRuleBooks } = await import("@/domain/admin");
    const role = await staffRoleOf(context.supabase as never, context.userId);
    if (!canReadRuleBooks(role)) throw new Error("Not found");
    const { readPersonaGrowth } = await import("@/lib/persona-benchmarks.server");
    return readPersonaGrowth();
  });
