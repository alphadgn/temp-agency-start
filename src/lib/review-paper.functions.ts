import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { applyFilter, contextFromSummary, filterSuggestions, reviewSchema } from "@/domain/risk-review";
import { paperAdjustment } from "@/domain/review-paper";
import { paperReviewGate } from "@/domain/review-qc";
import type { Json } from "@/integrations/supabase/types";

export const readReviewDecisions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ reviewId: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const { requireAdminRole } = await import("@/lib/admin.server");
    await requireAdminRole(context.supabase, context.userId);
    const { data: rows, error } = await context.supabase.from("review_suggestion_decisions").select("suggestion_index,action,candidate_id,source_candidate_id,created_at").eq("user_id", context.userId).eq("review_id", data.reviewId);
    if (error) throw new Error("Suggestion decisions could not be read.");
    return rows ?? [];
  });

export const decideReviewSuggestion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ reviewId: z.string().uuid(), index: z.number().int().min(0).max(100), action: z.enum(["paper", "reject"]), sourceCandidateId: z.string().uuid().optional() }).parse(d))
  .handler(async ({ context, data }): Promise<{ ok: true } | { ok: false; reason: string }> => {
    const { requireAdminRole } = await import("@/lib/admin.server");
    await requireAdminRole(context.supabase, context.userId);
    // Authorize the row before loading privileged persistence. Never accept model values from the client.
    const { data: row, error } = await context.supabase.from("risk_reviews").select("id,review,input_summary,created_at").eq("id", data.reviewId).eq("user_id", context.userId).maybeSingle();
    if (error || !row) return { ok: false, reason: "That review is not yours or could not be read." };
    const parsed = reviewSchema.safeParse(row.review);
    if (!parsed.success) return { ok: false, reason: "That review could not be verified." };
    const review = parsed.data.adjustments.every((a) => a.label !== undefined) ? parsed.data : applyFilter(parsed.data, contextFromSummary(row.input_summary), filterSuggestions);
    const suggestion = review.adjustments[data.index];
    if (!suggestion || suggestion.label === "applied by the app") return { ok: false, reason: "That suggestion cannot be acted on." };
    let config: Json = null;
    if (data.action === "paper") {
      const gate = paperReviewGate(review, row.input_summary, row.created_at);
      if (!gate.ok) return gate;
      if (!data.sourceCandidateId) return { ok: false, reason: "Choose the paper research agent to copy." };
      const { data: source, error: sourceError } = await context.supabase.from("paper_tournament_candidates").select("config,venue,category,status").eq("id", data.sourceCandidateId).eq("user_id", context.userId).maybeSingle();
      if (sourceError || !source || source.status !== "running" || source.venue !== "kraken" || source.category !== "crypto") return { ok: false, reason: "Choose a running Kraken spot paper research agent." };
      const prepared = paperAdjustment(suggestion, source.config);
      if (!prepared.ok) return prepared;
      config = prepared.config as Json;
      const { configHash } = await import("@/domain/suggestion-research");
      const hash = await configHash(config);
      const { data: opportunity, error: opportunityError } = await context.supabase.from("review_paper_opportunities").select("ready_for_paper,expires_at,source_config_hash")
        .eq("user_id", context.userId).eq("review_id", data.reviewId).eq("suggestion_index", data.index).eq("source_candidate_id", data.sourceCandidateId).eq("config_hash", hash).maybeSingle();
      if (opportunityError || !opportunity?.ready_for_paper || Date.parse(opportunity.expires_at) <= Date.now() || opportunity.source_config_hash !== await configHash(source.config)) return { ok: false, reason: "Run the opportunity's Research, Fact-check and pre-paper QC checks before Trade paper. Stale or changed evidence requires a new review." };
    }
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { error: saveError } = await db.rpc("decide_review_suggestion", { _user_id: context.userId, _review_id: data.reviewId, _suggestion_index: data.index, _action: data.action, ...(data.sourceCandidateId ? { _source_candidate_id: data.sourceCandidateId } : {}), _config: config, _suggestion: suggestion as Json });
    if (saveError) {
      const known = ["Paper reserve needs at least $250", "Paper research is updating. Retry shortly", "Start a paper research account first", "Eligible paper research agent not found"];
      return { ok: false, reason: known.includes(saveError.message) ? saveError.message : "The decision could not be saved. Live settings are unchanged." };
    }
    return { ok: true };
  });