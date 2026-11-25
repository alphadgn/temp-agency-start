import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
const input = z.object({ reviewId: z.string().uuid(), index: z.number().int().min(0).max(100), sourceCandidateId: z.string().uuid() });
export const preparePaperOpportunity = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator((d: unknown) => input.parse(d)).handler(async ({ context, data }) => {
  const { requireAdminRole } = await import("@/lib/admin.server");
  await requireAdminRole(context.supabase, context.userId);
  const { holderTempCount } = await import("@/lib/holder-count.server");
  const owner = await holderTempCount(context.supabase, context.userId);
  if (owner.unreadable || (owner.held ?? 0) < 1) throw new Error("Sign in with a verified TEMP holder wallet to run research.");
  const { data: review } = await context.supabase.from("risk_reviews").select("id").eq("id", data.reviewId).eq("user_id", context.userId).maybeSingle();
  if (!review) throw new Error("That review is not yours.");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { prepareReviewOpportunity } = await import("@/lib/review-opportunity.server");
  return prepareReviewOpportunity(supabaseAdmin, context.userId, data.reviewId, data.index, data.sourceCandidateId);
});
export const readPaperOpportunities = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth]).inputValidator((d: unknown) => z.object({ reviewId: z.string().uuid() }).parse(d)).handler(async ({ context, data }) => {
  const { requireAdminRole } = await import("@/lib/admin.server");
  await requireAdminRole(context.supabase, context.userId);
  const { data: rows, error } = await context.supabase.from("review_paper_opportunities").select("*").eq("user_id", context.userId).eq("review_id", data.reviewId).order("created_at", { ascending: false }).limit(100);
  if (error) throw new Error("The recorded research opportunities could not be read.");
  return rows ?? [];
});