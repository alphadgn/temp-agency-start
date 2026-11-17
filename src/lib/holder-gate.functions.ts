import { createServerFn } from "@tanstack/react-start";

import { holderAccessStatus, type HolderAccessStatus } from "@/domain/holder-access";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Whether this wallet may open holder pages. Returns a status only:
 * no count, no token ids, no other account fields.
 */
export const holderPageAccess = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ status: HolderAccessStatus }> => {
    const { holderTempCount } = await import("@/lib/holder-count.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const count = await holderTempCount(supabaseAdmin, context.userId);
    return { status: holderAccessStatus(count) };
  });
