import { DEFAULT_PLAN, type AgentRole, type RosterPlan } from "@/domain/plan";

/**
 * The holder's saved roster plan, read server-side. Any server path that needs
 * the plan (for example `mayLeaveDeskForResearch` via `idleReason`) reads it
 * here, never a session default.
 */

const ROLES: readonly AgentRole[] = ["auto", "research", "research_ii", "copilot", "floor", "training"];

/** Coerce stored JSON into a valid plan. Autonomous without an agreement is never returned. */
export function normalizePlan(raw: unknown): RosterPlan {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const roles: Record<number, AgentRole> = {};
  if (r["roles"] && typeof r["roles"] === "object") {
    for (const [k, v] of Object.entries(r["roles"] as Record<string, unknown>)) {
      const id = Number(k);
      if (Number.isInteger(id) && id >= 1 && id <= 2222 && ROLES.includes(v as AgentRole)) {
        roles[id] = v as AgentRole;
      }
    }
  }
  const agreedAt =
    typeof r["authorityAgreedAt"] === "number" && Number.isFinite(r["authorityAgreedAt"])
      ? r["authorityAgreedAt"]
      : null;
  const autonomous = r["tradeAuthority"] === "autonomous" && agreedAt !== null;
  return {
    mode: r["mode"] === "team" ? "team" : DEFAULT_PLAN.mode,
    infoPolicy: r["infoPolicy"] === "auto" ? "auto" : DEFAULT_PLAN.infoPolicy,
    roles,
    autoCountersign: r["autoCountersign"] === true,
    tradeAuthority: autonomous ? "autonomous" : "countersign",
    authorityAgreedAt: autonomous ? agreedAt : null,
  };
}

export async function loadRosterPlan(userId: string): Promise<RosterPlan> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("agency_plans" as never)
    .select("plan")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error("Could not read the agency plan");
  return normalizePlan((data as { plan?: unknown } | null)?.plan);
}

/** Minimal shape of the signed-in client this reader needs (easy to fake in tests). */
interface PlanReader {
  from(table: string): {
    select(cols: string): {
      eq(col: string, v: string): { maybeSingle(): PromiseLike<{ data: unknown; error: unknown }> };
    };
  };
}

/**
 * The signed-in holder's saved plan, read as that holder (RLS own row), with
 * Automatic as the truth for who signs orders. getAgencyPlan calls this.
 */
export async function readAgencyPlanAs(supabase: PlanReader, userId: string): Promise<RosterPlan> {
  const { withAuthority } = await import("@/domain/plan");
  const [{ data, error }, { data: profile }] = await Promise.all([
    supabase.from("agency_plans").select("plan").eq("user_id", userId).maybeSingle(),
    supabase.from("profiles").select("automatic").eq("id", userId).maybeSingle(),
  ]);
  if (error) throw new Error("Could not read your agency settings");
  return withAuthority(
    normalizePlan((data as { plan?: unknown } | null)?.plan),
    (profile as { automatic?: boolean } | null)?.automatic === true,
  );
}
