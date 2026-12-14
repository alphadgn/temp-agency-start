import { createHash } from "node:crypto";
import { ideaState, stableIdeaJson, tradeIdeaSchema, type TradeIdea } from "@/domain/trade-idea";
import type { Json } from "@/integrations/supabase/types";

export function ideaFingerprint(idea: TradeIdea): { contentHash: string; dedupeKey: string } {
  const contentHash = createHash("sha256").update(stableIdeaJson(idea)).digest("hex");
  const dedupeKey = createHash("sha256").update(stableIdeaJson([
    idea.userId, idea.sourceType, idea.instrument, idea.direction,
    idea.strategyId, idea.strategyVersion, idea.windowKey, contentHash,
  ])).digest("hex");
  return { contentHash, dedupeKey };
}

/** Server-only observation writer. No imports of any executor or credential module. */
export async function recordTradeIdea(input: TradeIdea, now = Date.now()): Promise<string> {
  const idea = tradeIdeaSchema.parse(input);
  const status = ideaState(idea, now);
  const { contentHash, dedupeKey } = ideaFingerprint(idea);
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const row = {
    user_id: idea.userId, source_type: idea.sourceType, source_ref: idea.sourceRef,
    mode: idea.mode, venue: idea.venue, instrument: idea.instrument, direction: idea.direction,
    strategy_id: idea.strategyId, strategy_version: idea.strategyVersion,
    timeframe: idea.timeframe, order_type: idea.orderType,
    entry_low: idea.entryLow, entry_high: idea.entryHigh, stop: idea.stop, targets: idea.targets,
    risk_reward: idea.riskReward, sizing: idea.sizing as NonNullable<Json>, evidence: idea.evidence as NonNullable<Json>,
    assumptions: idea.assumptions as NonNullable<Json>, confidence: idea.confidence,
    confidence_meaning: idea.confidenceMeaning, validation: idea.validation,
    invalidation: idea.invalidation, expires_at: idea.expiresAt,
    state: status.state, state_reason: status.reason, window_key: idea.windowKey,
    content_hash: contentHash, dedupe_key: dedupeKey, grants_authority: false,
  };
  const { data, error } = await db.from("trade_ideas").upsert(row, {
    onConflict: "dedupe_key", ignoreDuplicates: true,
  }).select("id").maybeSingle();
  if (error) throw new Error(error.message);
  if (data) return data.id;
  const existing = await db.from("trade_ideas").select("id").eq("dedupe_key", dedupeKey).single();
  if (existing.error) throw new Error(existing.error.message);
  return existing.data.id;
}

/** State-only expiry, bounded by time in the database rather than loading all ideas. */
export async function expireTradeIdeas(now: number): Promise<void> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { error } = await db.from("trade_ideas").update({ state: "expired", state_reason: "The idea window has ended." })
    .in("state", ["candidate", "incomplete", "rejected", "validated"])
    .lte("expires_at", new Date(now).toISOString());
  if (error) throw new Error(error.message);
}
