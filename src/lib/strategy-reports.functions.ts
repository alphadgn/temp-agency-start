import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Strategy Reports are super-admin only. The tab checks the role, and every
 * function checks it again before the service role reads or writes.
 */

async function requireSuperAdmin(context: { supabase: unknown; userId: string }): Promise<void> {
  const { staffRoleOf } = await import("@/lib/admin.server");
  const { canUseControls } = await import("@/domain/admin");
  const role = await staffRoleOf(context.supabase as never, context.userId);
  if (!canUseControls(role)) throw new Error("Not found");
}

export const adminStrategyReports = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireSuperAdmin(context);
    const { audit } = await import("@/lib/admin.server");
    const { listStrategyReports } = await import("@/lib/strategy-reports.server");
    const reports = await listStrategyReports();
    await audit(context.userId, "strategy_reports_read", null, null);
    return { reports };
  });

export const adminStrategyReport = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ context, data }) => {
    await requireSuperAdmin(context);
    const { audit } = await import("@/lib/admin.server");
    const { getStrategyReport } = await import("@/lib/strategy-reports.server");
    const report = await getStrategyReport(data.id);
    await audit(context.userId, "strategy_report_read", data.id, null);
    if (!report) throw new Error("Not found");
    return { report };
  });

export const adminResolveStrategyFlag = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    id: z.string().uuid(),
    flagId: z.string().min(1).max(80),
    resolved: z.boolean(),
  }).parse(input))
  .handler(async ({ context, data }) => {
    await requireSuperAdmin(context);
    const { audit } = await import("@/lib/admin.server");
    const { setStrategyReportFlag } = await import("@/lib/strategy-reports.server");
    const result = await setStrategyReportFlag(data.id, data.flagId, data.resolved);
    await audit(context.userId, data.resolved ? "strategy_flag_resolve" : "strategy_flag_reopen", data.id, data.flagId);
    return result;
  });
