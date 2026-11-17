import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
import { holderStrategySchema } from "@/domain/holder-strategy";

/** Save writes the setup on the account. It does not arm and does not place an order. */
export const saveHolderStrategySetup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((data: unknown) => holderStrategySchema.parse(data))
  .handler(async ({ data, context }) => {
    const { requireHolder } = await import("@/lib/holder-policy.server");
    await requireHolder(context.userId);
    if (data.strategyId) {
      const { data: strategy, error } = await context.supabase
        .from("strategies")
        .select("id")
        .eq("user_id", context.userId)
        .eq("id", data.strategyId)
        .maybeSingle();
      if (error || !strategy) throw new Error("Choose a strategy saved on your account.");
    }
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await db
      .from("holder_strategy_setups")
      .insert({ user_id: context.userId, source: data.source, config: data })
      .select("id")
      .single();
    if (error) throw new Error("Your strategy could not be saved.");
    return { id: row.id };
  });

export const readHolderStrategySetups = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("holder_strategy_setups")
      .select("id,source,config,created_at")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error("Saved strategies could not be read.");
    const { loadTradingFacts } = await import("@/lib/trading-type-facts.server");
    const { applySwitchOffPlans } = await import("@/lib/holder-strategy.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const facts = await loadTradingFacts(context.userId);
    return applySwitchOffPlans(
      context.userId,
      data ?? [],
      facts,
      supabaseAdmin as unknown as Parameters<typeof applySwitchOffPlans>[3],
    );
  });

/**
 * Read setups for the edit menu. Does not write. A switched-off type is
 * flagged so the row can ask for an available type. Nothing is armed here.
 */
export const readHolderStrategySetupView = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("holder_strategy_setups")
      .select("id,source,config,created_at")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error("Saved strategies could not be read.");
    const { loadTradingFacts } = await import("@/lib/trading-type-facts.server");
    const { planSavedSetupSwitchOff } = await import("@/domain/trading-types");
    const { savedSetupLabel } = await import("@/domain/holder-strategy");
    const facts = await loadTradingFacts(context.userId);
    return (data ?? []).map((row) => ({
      id: row.id,
      config: row.config,
      label: savedSetupLabel(row.config),
      needsType: planSavedSetupSwitchOff(row.config, facts).needsType,
    }));
  });

/** Paper arm is open only for a holder with an Analyst-or-higher agent. Keys are read fresh. */
export const readStrategyArmEligibility = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }) => {
    const { loadTradingFacts } = await import("@/lib/trading-type-facts.server");
    const facts = await loadTradingFacts(context.userId);
    return {
      paper: facts.paperReason === null,
      reason: facts.paperReason,
      keys: facts.keys,
      level: facts.level,
    };
  });

/** Arm this one setup, disarm any other, and wire Kraken or Robinhood paper to the scheduler. */
export const armHolderStrategySetup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((data: unknown) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { armSavedSetup } = await import("@/lib/holder-strategy.server");
    const { loadTradingFacts } = await import("@/lib/trading-type-facts.server");
    const facts = await loadTradingFacts(context.userId);
    return armSavedSetup(context.userId, data.id, undefined, facts);
  });
