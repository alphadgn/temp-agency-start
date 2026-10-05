import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { RosterPlan } from "@/domain/plan";

/** Agency Settings, saved per holder. Holder configuration, never an employment event. */

export const getAgencyPlan = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<RosterPlan> => {
    const { normalizePlan } = await import("@/lib/agency-plan.server");
    const { data, error } = await context.supabase
      .from("agency_plans" as never)
      .select("plan")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error("Could not read your agency settings");
    return normalizePlan((data as { plan?: unknown } | null)?.plan);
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
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => PlanInput.parse(input))
  .handler(async ({ data, context }): Promise<RosterPlan> => {
    const { normalizePlan } = await import("@/lib/agency-plan.server");
    // Normalising enforces the domain rule: no autonomous without an agreement.
    const plan = normalizePlan(data);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("agency_plans" as never)
      .upsert({ user_id: context.userId, plan } as never, { onConflict: "user_id" });
    if (error) throw new Error("Could not save your agency settings");
    return plan;
  });
