import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Nav probe. Returns a boolean and no cycle rows. */
export const thinkTankReportsVisible = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { thinkTankReportVisibility } = await import("@/lib/think-tank-reports.server");
    return thinkTankReportVisibility(context.supabase, context.userId);
  });

/** Cycle reports. Denied callers get the same answer as a missing page. */
export const listThinkTankReports = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { assertThinkTankReports } = await import("@/lib/think-tank-reports.server");
    await assertThinkTankReports(context.supabase, context.userId);
    const { listCycles, listRecommendations } = await import("@/lib/think-tank-store.server");
    const [cycles, recommendations] = await Promise.all([listCycles(24), listRecommendations(null, 200)]);
    const { listCurrentPresentations } = await import("@/lib/career-strategy-file.server");
    const current = await listCurrentPresentations().catch(() => []);
    return { cycles, recommendations, current };
  });
