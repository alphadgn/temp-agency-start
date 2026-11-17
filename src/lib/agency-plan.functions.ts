import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
import type { RosterPlan } from "@/domain/plan";

/** Agency Settings, saved per holder. Holder configuration, never an employment event. */

export const getAgencyPlan = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }): Promise<RosterPlan> => {
    const { readAgencyPlanAs } = await import("@/lib/agency-plan.server");
    return readAgencyPlanAs(context.supabase as never, context.userId);
  });

const PlanInput = z.object({
  mode: z.enum(["solo", "team"]),
  infoPolicy: z.enum(["ask", "auto"]),
  roles: z.record(
    z.string().regex(/^\d{1,4}$/),
    z.enum(["auto", "research", "research_ii", "copilot", "floor", "training"]),
  ),
  autoCountersign: z.boolean(),
  tradeAuthority: z.enum(["countersign", "autonomous"]),
  authorityAgreedAt: z.number().finite().nullable(),
});

export const saveAgencyPlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((input: unknown) => PlanInput.parse(input))
  .handler(async ({ data, context }): Promise<RosterPlan> => {
    const { normalizePlan } = await import("@/lib/agency-plan.server");
    // Normalising enforces the domain rule: no autonomous without an agreement.
    const plan = normalizePlan(data);
    // Who signs orders is one switch with Automatic: change it through the
    // shared path so both always agree.
    const { data: profile } = await context.supabase
      .from("profiles")
      .select("automatic")
      .eq("id", context.userId)
      .maybeSingle();
    const wantAuto = plan.tradeAuthority === "autonomous";
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (wantAuto && profile?.automatic !== true) {
      throw new Error("Autonomous is switched on by Go live on a strategy, on the Strategy page.");
    }
    if (wantAuto !== (profile?.automatic === true)) {
      const { applyAuthority } = await import("@/lib/authority.server");
      // Save the other choices first, so the authority switch builds on them.
      await supabaseAdmin
        .from("agency_plans" as never)
        .upsert({ user_id: context.userId, plan: { ...plan, tradeAuthority: "countersign", authorityAgreedAt: plan.authorityAgreedAt } } as never, { onConflict: "user_id" });
      const r = await applyAuthority({
        supabase: context.supabase,
        userId: context.userId,
        automatic: wantAuto,
        agreed: plan.authorityAgreedAt !== null,
      });
      if (!r.ok) throw new Error(r.detail);
      const { withAuthority } = await import("@/domain/plan");
      return withAuthority({ ...plan, authorityAgreedAt: wantAuto ? plan.authorityAgreedAt : null }, wantAuto);
    }
    const { error } = await supabaseAdmin
      .from("agency_plans" as never)
      .upsert({ user_id: context.userId, plan } as never, { onConflict: "user_id" });
    if (error) throw new Error("Could not save your agency settings");
    return plan;
  });
