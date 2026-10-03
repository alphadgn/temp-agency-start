import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { StateChangeResult, TradingControl } from "@/lib/trading-state.server";

/** The trading control from the browser's side: read it, switch it. */

export const getTradingControl = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<TradingControl> => {
    const { readTradingControl } = await import("@/lib/trading-state.server");
    return readTradingControl(context.userId);
  });

export const setTradingState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ state: z.enum(["running", "paused", "stopped"]) }).parse(d))
  .handler(async ({ data, context }): Promise<StateChangeResult> => {
    const { applyTradingState } = await import("@/lib/trading-state.server");
    return applyTradingState(context.userId, data.state);
  });

export const setAutomatic = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ automatic: z.boolean(), notices: z.boolean().optional() }).parse(d),
  )
  .handler(async ({ data, context }): Promise<{ ok: boolean; detail: string; control: TradingControl }> => {
    const { readTradingControl } = await import("@/lib/trading-state.server");
    let armedNote = "";
    if (data.automatic) {
      // Once the click is gone, the caps are the only brake. No caps, no Automatic.
      const { strategyRuleSchema } = await import("@/domain/strategy");
      const { data: armed } = await context.supabase
        .from("strategies")
        .select("name,params")
        .eq("user_id", context.userId)
        .eq("armed", true);
      // Nothing armed yet: arm the most careful house strategy, so Automatic
      // always has per-trade and daily caps to work inside.
      if (!armed || armed.length === 0) {
        const { armHousePreset } = await import("@/lib/strategy.functions");
        const { presetRules } = await import("@/domain/presets");
        const used = await armHousePreset(context.supabase, context.userId, "cautious");
        const rule = presetRules("cautious")[0];
        armedNote = rule
          ? ` ${used.name} was armed for you: $${rule.max_stake_usd} a trade, $${rule.daily_cap_usd} a day. Change it on the Strategy tab.`
          : ` ${used.name} was armed for you. Change it on the Strategy tab.`;
      }
      for (const s of armed ?? []) {
        const rules = ((s.params as { rules?: unknown[] } | null)?.rules ?? []) as unknown[];
        const bad = rules.some((r) => {
          const parsed = strategyRuleSchema.safeParse(r);
          return !parsed.success || !(parsed.data.max_stake_usd > 0) || !(parsed.data.daily_cap_usd > 0);
        });
        if (rules.length === 0 || bad) {
          return {
            ok: false,
            detail: `"${s.name}" needs a per-trade stake (‘max_stake_usd’) and a daily cap (‘daily_cap_usd’) on every rule before Automatic can be switched on.`,
            control: await readTradingControl(context.userId),
          };
        }
      }
    }
    const patch: { automatic: boolean; automatic_notices?: boolean } = { automatic: data.automatic };
    if (data.notices !== undefined) patch.automatic_notices = data.notices;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("profiles").update(patch).eq("id", context.userId);
    if (error) throw new Error(error.message);
    return {
      ok: true,
      detail: data.automatic
        ? `Automatic is on. Orders are placed as soon as they clear the checks.${armedNote}`
        : "Automatic is off. Every proposal waits for your approval.",
      control: await readTradingControl(context.userId),
    };
  });
