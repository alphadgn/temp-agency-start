import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { TradingControl } from "@/lib/trading-state.server";

/**
 * Who signs orders. ONE switch: `profiles.automatic` is the stored truth.
 * Automatic on is the plan's "autonomous" authority, off is "countersign".
 * Every path that changes either one comes through here and writes both, so
 * they can never disagree. Turning it on needs the holder's agreement and
 * per-trade and daily caps on every armed rule. Live orders still need live
 * trading switched on; that gate is separate and untouched.
 */
export async function applyAuthority(input: {
  readonly supabase: SupabaseClient<Database>;
  readonly userId: string;
  readonly automatic: boolean;
  readonly agreed: boolean;
  readonly notices?: boolean | undefined;
}): Promise<{ ok: boolean; detail: string; control: TradingControl }> {
  const { supabase, userId } = input;
  const { readTradingControl } = await import("@/lib/trading-state.server");
  const { loadRosterPlan } = await import("@/lib/agency-plan.server");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  let armedNote = "";
  const current = await loadRosterPlan(userId);

  if (input.automatic) {
    if (!input.agreed && current.authorityAgreedAt === null) {
      return {
        ok: false,
        detail:
          "Automatic is autonomous authority: tick the agreement first. Orders would reach the venue with no person present.",
        control: await readTradingControl(userId),
      };
    }
    // Once the click is gone, the caps are the only brake. No caps, no Automatic.
    const { strategyRuleSchema } = await import("@/domain/strategy");
    const { data: armed } = await supabase
      .from("strategies")
      .select("name,params")
      .eq("user_id", userId)
      .eq("armed", true);
    if (!armed || armed.length === 0) {
      const { armHousePreset } = await import("@/lib/strategy.functions");
      const { presetRules } = await import("@/domain/presets");
      const used = await armHousePreset(supabase, userId, "cautious");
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
          control: await readTradingControl(userId),
        };
      }
    }
  }

  const patch: { automatic: boolean; automatic_notices?: boolean } = { automatic: input.automatic };
  if (input.notices !== undefined) patch.automatic_notices = input.notices;
  const { error } = await supabaseAdmin.from("profiles").update(patch).eq("id", userId);
  if (error) throw new Error(error.message);

  const plan = input.automatic
    ? { ...current, tradeAuthority: "autonomous" as const, authorityAgreedAt: current.authorityAgreedAt ?? Date.now() }
    : { ...current, tradeAuthority: "countersign" as const, authorityAgreedAt: null };
  const { error: planError } = await supabaseAdmin
    .from("agency_plans" as never)
    .upsert({ user_id: userId, plan } as never, { onConflict: "user_id" });
  if (planError) throw new Error("Could not save the signing authority to your agency settings");

  return {
    ok: true,
    detail: input.automatic
      ? `Automatic is on (autonomous). Orders are placed as soon as they clear the checks.${armedNote}`
      : "Automatic is off (countersign). Every proposal waits for your approval.",
    control: await readTradingControl(userId),
  };
}
