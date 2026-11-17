import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
export const readV14ResearchAdmin = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth, requireHolderAuth]).handler(async ({ context }) => {
  const { staffRoleOf, audit } = await import("@/lib/admin.server");
  const role = await staffRoleOf(context.supabase, context.userId);
  if (!role) throw new Error("Not found");
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const [runs, events, reviews, bonuses] = await Promise.all([
    db.from("think_tank_runs").select("id,cycle_at,week_start,designated_trade_id,status").order("cycle_at", { ascending: false }).limit(100),
    db.from("think_tank_events").select("id,kind,week_start,points,at").order("at", { ascending: false }).limit(100),
    db.from("agent_transfer_reviews").select("id,token_id,status,reason,at").eq("status", "pending").order("at", { ascending: false }).limit(100),
    db.from("agent_promotion_paid").select("id,token_id,rank,status,at").eq("status", "pending").order("at", { ascending: false }).limit(100),
  ]);
  if ([runs, events, reviews, bonuses].some((r) => r.error)) throw new Error("Research and transfer reviews could not be read.");
  await audit(context.userId, "view_v14_research", null, null);
  return { runs: runs.data ?? [], events: events.data ?? [], reviews: reviews.data ?? [], bonuses: bonuses.data ?? [] };
});