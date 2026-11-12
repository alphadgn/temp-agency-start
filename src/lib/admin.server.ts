import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import { resolveStaffRole, type StaffRole } from "@/domain/admin";

/**
 * Server-only staff checks. Every admin server function calls `staffRoleOf`
 * itself; nothing trusts a client flag.
 */

const ROLES = ["super_admin", "admin", "support"] as const;

/** Reads the caller's roles through has_role (as the caller) and their verified wallets. */
export async function staffRoleOf(supabase: SupabaseClient<Database>, userId: string): Promise<StaffRole | null> {
  const checks = await Promise.all(
    ROLES.map(async (role) => {
      const { data, error } = await supabase.rpc("has_role" as never, { _user_id: userId, _role: role } as never);
      return !error && data === true ? role : null;
    }),
  );
  const { data: links } = await supabase.from("wallet_links").select("address").eq("user_id", userId);
  return resolveStaffRole({
    roles: checks.filter((r): r is (typeof ROLES)[number] => r !== null),
    wallets: (links ?? []).map((l) => l.address),
  });
}

export async function audit(actor: string, action: string, target: string | null, reason: string | null): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  await supabaseAdmin.from("admin_audit" as never).insert({ actor, action, target, reason } as never);
}

/** The app-wide live placement pause. Read fresh on every decision and desk run. */
export async function killSwitchActive(): Promise<boolean> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("app_controls" as never)
    .select("active")
    .eq("key", "live_kill_switch")
    .maybeSingle();
  // Fail closed: if the switch cannot be read, live placement does not proceed.
  if (error) return true;
  // Missing controls are never an authorization to place live orders.
  if (!data) return true;
  return (data as { active?: boolean }).active !== false;
}

/** One line in the system health log. Never throws. */
export async function logSystemEvent(source: string, ok: boolean, detail = ""): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("system_events" as never).insert({ source, ok, detail: detail.slice(0, 300) } as never);
  } catch {
    /* health logging never breaks the caller */
  }
}
