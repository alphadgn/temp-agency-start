import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
import { riskSaveInput } from "@/domain/risk-management";

/**
 * The Risk management container's server calls. The work is in
 * `risk-management.server.ts`; the page computes the risk with the pure
 * `riskReport` and every save is re-checked there.
 */

export const readRiskManagement = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }) => {
    const { riskManagementFor } = await import("@/lib/risk-management.server");
    return riskManagementFor(context.userId);
  });

export const saveRiskManagement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => riskSaveInput.parse(d))
  .handler(async ({ context, data }) => {
    const { saveRiskManagementFor } = await import("@/lib/risk-management.server");
    return saveRiskManagementFor(context.userId, data);
  });
