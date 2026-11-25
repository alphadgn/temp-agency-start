import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
export const readSuggestionCycles = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { requireAdminRole } = await import("@/lib/admin.server");
  await requireAdminRole(context.supabase, context.userId);
  const { data: opportunities, error } = await context.supabase.from("review_paper_opportunities").select("id,review_id,suggestion_index,config_hash,stages,created_at,ready_for_paper").eq("user_id", context.userId).order("created_at", { ascending: false }).limit(20);
  if (error) throw new Error("Suggestion cycles could not be read.");
  return Promise.all((opportunities ?? []).map(async opportunity => {
    const { data: decision, error: decisionError } = await context.supabase.from("review_suggestion_decisions").select("action,candidate_id,created_at").eq("user_id", context.userId).eq("review_id", opportunity.review_id).eq("suggestion_index", opportunity.suggestion_index).maybeSingle();
    if (decisionError) throw new Error("The cycle's decision could not be read.");
    const candidateId = decision?.candidate_id;
    if (!candidateId) return { ...opportunity, decision, candidate: null, counts: null };
    const { data: candidate, error: candidateError } = await context.supabase.from("paper_tournament_candidates").select("name,status").eq("user_id", context.userId).eq("id", candidateId).maybeSingle();
    if (candidateError) throw new Error("The cycle's research agent could not be read.");
    const statuses = await Promise.all((["pending", "open", "closed"] as const).map(async status => {
      const { count, error: countError } = await context.supabase.from("paper_tournament_trades").select("id", { head: true, count: "exact" }).eq("user_id", context.userId).eq("candidate_id", candidateId).eq("status", status);
      if (countError) throw new Error("The cycle's trades could not be counted.");
      return count ?? 0;
    }));
    return { ...opportunity, decision, candidate, counts: { pending: statuses[0] ?? 0, open: statuses[1] ?? 0, closed: statuses[2] ?? 0 } };
  }));
});