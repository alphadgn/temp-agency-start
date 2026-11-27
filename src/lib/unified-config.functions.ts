import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { liveSectionsInputSchema } from "@/domain/live-sections";
import { PROVIDERS, unifiedConfigInputSchema } from "@/domain/unified-config";
import type { UnifiedDashboardSnapshot } from "@/lib/unified-config.server";
import type { SafetyGateAuditRow } from "@/lib/safety-gate.server";

export const readUnifiedTradingDashboard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<UnifiedDashboardSnapshot> => {
    const { readUnifiedDashboardFor } = await import("@/lib/unified-config.server");
    return readUnifiedDashboardFor(context.userId);
  });

const savePayloadSchema = z.object({
  config: unifiedConfigInputSchema,
  strategyPatch: z
    .object({
      strategyId: z.string().uuid(),
      stopLossPct: z.number().finite().positive().max(50),
      trailingStopPct: z.number().finite().positive().max(50),
      takeProfitPct: z.number().finite().positive().max(200),
      spotEdgeFloorPoints: z.number().finite().min(0).max(50),
    })
    .nullable()
    .optional(),
});

export const saveUnifiedTradingConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => savePayloadSchema.parse(d))
  .handler(async ({ context, data }) => {
    const { saveUnifiedConfigFor } = await import("@/lib/unified-config.server");
    return saveUnifiedConfigFor(context.userId, data.config, data.strategyPatch ?? null);
  });

export const saveLiveTradingSections = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => liveSectionsInputSchema.parse(d))
  .handler(async ({ context, data }) => {
    const { saveLiveSectionsFor } = await import("@/lib/unified-config.server");
    return saveLiveSectionsFor(context.userId, { ...data, permissionsConfirmed: true });
  });

export const activateLiveTrading = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { activateLiveFor } = await import("@/lib/unified-config.server");
    return activateLiveFor(context.userId, context.supabase);
  });

export const toggleUnifiedSuspension = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        kind: z.enum(["provider", "agent", "strategy"]),
        id: z.string().min(1).max(120),
        suspended: z.boolean(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const { toggleSuspensionFor } = await import("@/lib/unified-config.server");
    return toggleSuspensionFor(context.userId, data);
  });

export const listSafetyGateAudit = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<readonly SafetyGateAuditRow[]> => {
    const { listSafetyGateDecisionsFor } = await import("@/lib/safety-gate.server");
    return listSafetyGateDecisionsFor(context.userId, 12);
  });

export const runSafetyGateDryRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        environment: z.enum(["paper", "live"]),
        provider: z.enum(PROVIDERS),
        symbol: z.string().min(1).max(32),
        stakeUsd: z.number().finite().positive().max(1_000_000),
        priceUsd: z.number().finite().positive().max(10_000_000),
        tempId: z.number().int().min(1).max(2222).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }): Promise<SafetyGateAuditRow> => {
    const { runSafetyGateForOrder } = await import("@/lib/safety-gate.server");
    const qty = Math.round((data.stakeUsd / data.priceUsd) * 1e6) / 1e6;
    const { audit } = await runSafetyGateForOrder({
      userId: context.userId,
      tempId: data.tempId ?? null,
      environment: data.environment,
      provider: data.provider,
      symbol: data.symbol.trim().toUpperCase(),
      side: "buy",
      qty,
      priceUsd: data.priceUsd,
      stakeUsd: data.stakeUsd,
      dryRun: true,
    });
    return audit;
  });