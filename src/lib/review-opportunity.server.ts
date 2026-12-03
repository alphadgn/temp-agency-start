import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json as DbJson } from "@/integrations/supabase/types";
// Required jsonb columns refuse null, so every stored value here is typed non-null.
type Json = NonNullable<DbJson>;
import { applyFilter, contextFromSummary, filterSuggestions, reviewSchema } from "@/domain/risk-review";
import { paperAdjustment } from "@/domain/review-paper";
import { configHash } from "@/domain/suggestion-research";
import { opportunityPreflight, type OpportunityObservation } from "@/domain/opportunity-preflight";
import { qcQualification } from "@/domain/suggestion-qualification";
import { paperReviewGate } from "@/domain/review-qc";
export async function prepareReviewOpportunity(db: SupabaseClient<Database>, userId: string, reviewId: string, index: number, sourceId: string) {
  const { data: reviewRow, error } = await db.from("risk_reviews").select("review,input_summary,created_at").eq("user_id", userId).eq("id", reviewId).maybeSingle();
  if (error || !reviewRow || Date.now() - Date.parse(reviewRow.created_at) > 86_400_000) throw new Error("Request a fresh review before preparing a paper opportunity.");
  const parsed = reviewSchema.safeParse(reviewRow.review);
  if (!parsed.success) throw new Error("The stored review could not be verified.");
  const review = parsed.data.adjustments.every(a => a.label !== undefined) ? parsed.data : applyFilter(parsed.data, contextFromSummary(reviewRow.input_summary), filterSuggestions);
  const gate = paperReviewGate(review, reviewRow.input_summary, reviewRow.created_at);
  if (!gate.ok) throw new Error(gate.reason);
  const suggestion = review.adjustments[index];
  if (!suggestion) throw new Error("The stored suggestion was not found.");
  const { data: source, error: sourceError } = await db.from("paper_tournament_candidates").select("config,status,venue,category,initial_budget_usd,stake_usd").eq("user_id", userId).eq("id", sourceId).maybeSingle();
  if (sourceError || !source || source.status !== "running" || source.venue !== "kraken" || source.category !== "crypto") throw new Error("Choose a matching running Kraken paper research agent.");
  const proposed = paperAdjustment(suggestion, source.config);
  if (!proposed.ok) throw new Error(proposed.reason);
  const hash = await configHash(proposed.config);
  const { data: existing, error: readError } = await db.from("review_paper_opportunities").select("*").eq("user_id", userId).eq("review_id", reviewId).eq("suggestion_index", index).eq("source_candidate_id", sourceId).eq("config_hash", hash).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (readError) throw new Error("The research opportunity could not be read.");
  if (existing && existing.ready_for_paper && Date.parse(existing.expires_at) > Date.now()) return existing;
  if (existing) throw new Error("This recorded opportunity lacks fresh evidence. Request a new review to prepare another opportunity.");
  const { paperFees, krakenDepth, TOURNAMENT_PAIRS } = await import("@/lib/paper-market.server");
  const fees = await paperFees(db, userId);
  const observations: OpportunityObservation[] = await Promise.all(TOURNAMENT_PAIRS.map(async pair => {
    const book = await krakenDepth(pair.kraken);
    return { pair: pair.pair, price: book?.asks[0]?.price ?? null, observedAt: book?.readAt ?? null, source: "Kraken public Depth", makerRate: fees.maker(pair.kraken), takerRate: fees.taker(pair.kraken), feeSource: fees.source };
  }));
  const pre = opportunityPreflight(observations, Date.now());
  // QC: the exact proposed configuration must qualify on walk-forward, holdout, benchmarks and deflated Sharpe.
  const { suggestionHistory } = await import("@/lib/suggestion-history.server");
  const budget = Number(source.initial_budget_usd);
  const history = await suggestionHistory(db, { userId, candidateId: sourceId, config: proposed.config, hash, budget, stake: Number(source.stake_usd), now: Date.now() });
  const qc = qcQualification(history, budget);
  const preflight = { ready: pre.ready && qc.pass, stages: pre.stages.map((s) => s.name === "QC" ? { name: "QC", status: qc.pass ? "passed" : qc.status, reasons: [...qc.reasons, "Paper only. No live authority."] } : s) };
  const { data: saved, error: saveError } = await db.from("review_paper_opportunities").insert({ user_id: userId, review_id: reviewId, suggestion_index: index, source_candidate_id: sourceId, source_config_hash: await configHash(source.config), config_hash: hash, config: proposed.config as Json, observation: observations as unknown as Json, stages: preflight.stages as Json, ready_for_paper: preflight.ready, expires_at: new Date(Date.now() + 300_000).toISOString() }).select("*").single();
  if (saveError || !saved) throw new Error("The opportunity could not be recorded. Retry shortly.");
  return saved;
}