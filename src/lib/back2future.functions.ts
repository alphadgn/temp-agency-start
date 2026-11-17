import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";

const strategyEnum = z.enum(["reentry", "pullback", "hedge"]);

/** The swept configurations for one strategy kind (server-only backtests, read with the service role). */
export const getSweepPanel = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => z.object({ strategy: strategyEnum }).parse(d))
  .handler(async ({ data, context }) => {
    const { readSweepPanel, applyTargets } = await import("@/lib/back2future.server");
    const [panel, targets] = await Promise.all([readSweepPanel(data.strategy), applyTargets(context.userId)]);
    return { panel, targets };
  });

export const previewSweepApply = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => z.object({ backtestId: z.string().uuid(), strategyId: z.string().uuid(), mode: z.enum(["live", "paper"]) }).parse(d))
  .handler(async ({ data, context }) => {
    const { previewApply } = await import("@/lib/back2future.server");
    return previewApply(context.userId, data.backtestId, data.strategyId, data.mode);
  });

export const applySweep = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => z.object({ backtestId: z.string().uuid(), strategyId: z.string().uuid(), mode: z.enum(["live", "paper"]) }).parse(d))
  .handler(async ({ data, context }) => {
    const { applySweepConfig } = await import("@/lib/back2future.server");
    return applySweepConfig(context.userId, data.backtestId, data.strategyId, data.mode);
  });

export const revertStrategyVersion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => z.object({ strategyId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { revertStrategy } = await import("@/lib/back2future.server");
    return revertStrategy(context.userId, data.strategyId);
  });
