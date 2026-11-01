import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { riskSaveInput } from "@/lib/risk-management.server";

/**
 * The Risk management container's server calls. The work is in
 * `risk-management.server.ts`; the page computes the risk with the pure
 * `riskReport` and every save is re-checked there.
 */

export const readRiskManagement = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { riskManagementFor } = await import("@/lib/risk-management.server");
    return riskManagementFor(context.userId);
  });

export const saveRiskManagement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => riskSaveInput.parse(d))
  .handler(async ({ context, data }) => {
    const { saveRiskManagementFor } = await import("@/lib/risk-management.server");
    return saveRiskManagementFor(context.userId, data);
  });
