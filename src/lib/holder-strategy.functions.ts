import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { holderStrategySchema } from "@/domain/holder-strategy";
export const saveHolderStrategySetup = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => holderStrategySchema.parse(data))
  .handler(async ({ data, context }) => {
    const { requireHolder } = await import("@/lib/holder-policy.server");
    await requireHolder(context.userId);
    if (data.strategyId && data.source !== "think_tank") {
      const { data: strategy, error } = await context.supabase.from("strategies").select("id").eq("user_id", context.userId).eq("id", data.strategyId).maybeSingle();
      if (error || !strategy) throw new Error("Choose a strategy saved on your account.");
    }
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await db.from("holder_strategy_setups").insert({ user_id: context.userId, source: data.source, config: data }).select("id").single();
    if (error) throw new Error("Your strategy could not be saved.");
    return { id: row.id };
  });
export const readHolderStrategySetups = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { data, error } = await context.supabase.from("holder_strategy_setups").select("id,source,config,created_at").eq("user_id", context.userId).order("created_at", { ascending: false });
  if (error) throw new Error("Saved strategies could not be read.");
  return data;
});