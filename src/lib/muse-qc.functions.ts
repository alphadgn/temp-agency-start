import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Muse QC is super_admin only. The tab checks the role, and every function
 * checks it again before the service role reads or writes. Accept does not
 * apply a parameter or knowledge change.
 */

async function requireSuperAdmin(context: { supabase: unknown; userId: string }): Promise<void> {
  const { staffRoleOf } = await import("@/lib/admin.server");
  const { canUseControls } = await import("@/domain/admin");
  const role = await staffRoleOf(context.supabase as never, context.userId);
  if (!canUseControls(role)) throw new Error("Not found");
}

export const adminMuseQc = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireSuperAdmin(context);
    const { audit } = await import("@/lib/admin.server");
    const { listCycles, listRecommendations } = await import("@/lib/think-tank-store.server");
    const [cycles, recommendations] = await Promise.all([listCycles(12), listRecommendations(null, 200)]);
    await audit(context.userId, "muse_qc_read", null, null);
    return { cycles, recommendations };
  });

export const decideMuseRecommendation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid(), decision: z.enum(["accept", "reject"]) }).parse(input))
  .handler(async ({ context, data }) => {
    await requireSuperAdmin(context);
    const { audit } = await import("@/lib/admin.server");
    const { decideRecommendation } = await import("@/lib/think-tank-store.server");
    const result = await decideRecommendation({ id: data.id, decision: data.decision, userId: context.userId });
    await audit(context.userId, data.decision === "accept" ? "muse_qc_accept" : "muse_qc_reject", data.id, result.recommendation.findingKey);
    return { status: result.recommendation.status, handoff: result.handoff };
  });
