/**
 * Server gate for cycle reports. Admin, super_admin, or a signed-in holder
 * with at least 10 TEMP NFTs. Everyone else is not found. The count is read
 * on the server; the browser flag is not trusted.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { canViewThinkTankReports } from "@/domain/muse-qc";
import type { Database } from "@/integrations/supabase/types";

export async function thinkTankReportVisibility(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<{ visible: boolean }> {
  const { staffRoleOf } = await import("@/lib/admin.server");
  const role = await staffRoleOf(supabase, userId);
  let heldTemps: number | null = null;
  if (role !== "admin" && role !== "super_admin") {
    const { holderTempCount } = await import("@/lib/holder-count.server");
    const count = await holderTempCount(supabase, userId);
    heldTemps = count.unreadable ? null : count.held;
  }
  return { visible: canViewThinkTankReports({ authenticated: true, role, heldTemps }) };
}

export async function assertThinkTankReports(supabase: SupabaseClient<Database>, userId: string): Promise<void> {
  const access = await thinkTankReportVisibility(supabase, userId);
  if (!access.visible) throw new Error("Not found");
}
