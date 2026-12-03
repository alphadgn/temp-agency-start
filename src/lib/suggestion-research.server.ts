import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json as DbJson } from "@/integrations/supabase/types";
// Required jsonb columns refuse null, so every stored value here is typed non-null.
type Json = NonNullable<DbJson>;
import { configHash, suggestionResearchChecks } from "@/domain/suggestion-research";
import { suggestionHistory } from "./suggestion-history.server";

/** Bounded, single-flight daily evidence checks. No model, credentials or order paths. */
export async function checkSuggestionResearch(db: SupabaseClient<Database>, userId: string, now = Date.now()) {
  const token = crypto.randomUUID();
  const { data: claimed, error: claimError } = await db.rpc("claim_suggestion_research", { _user_id: userId, _token: token });
  if (claimError) throw new Error("Research checks could not be claimed.");
  if (!claimed) return 0;
  try {
    const { data: decisions, error } = await db.from("review_suggestion_decisions").select("candidate_id")
      .eq("user_id", userId).eq("action", "paper").order("created_at", { ascending: false }).limit(50);
    if (error) throw new Error("Paper suggestion decisions could not be read.");
    let checked = 0;
    for (const d of decisions ?? []) {
      if (checked >= 2) break;
      if (!d.candidate_id) continue;
      const { data: c, error: candidateError } = await db.from("paper_tournament_candidates").select("*")
        .eq("id", d.candidate_id).eq("user_id", userId).maybeSingle();
      if (candidateError) throw new Error("Paper research agent could not be read.");
      if (!c || c.venue !== "kraken" || c.category !== "crypto") continue;
      const hash = await configHash(c.config);
      const day = new Date(now).toISOString().slice(0, 10);
      const { data: existing, error: existingError } = await db.from("suggestion_research_checks").select("id")
        .eq("candidate_id", c.id).eq("user_id", userId).eq("config_hash", hash).eq("check_day", day).maybeSingle();
      if (existingError) throw new Error("Previous research checks could not be read.");
      if (existing) continue;
      const { data: rows, error: tradeError } = await db.from("paper_tournament_trades")
        .select("opened_at,closed_at,net_usd,entry_price,exit_price,qty,entry_fee_usd,exit_fee_usd")
        .eq("user_id", userId).eq("candidate_id", c.id).eq("status", "closed").order("closed_at").limit(5001);
      if (tradeError) throw new Error("Paper evidence could not be read.");
      if ((rows?.length ?? 0) > 5000) throw new Error("Research evidence exceeds this check's limit; complete review is required.");
      const trades = (rows ?? []).map((t) => ({ openedAt: t.opened_at ? Date.parse(t.opened_at) : NaN, closedAt: t.closed_at ? Date.parse(t.closed_at) : NaN,
        netUsd: t.net_usd === null ? NaN : Number(t.net_usd), entry: t.entry_price, exit: t.exit_price, qty: t.qty, entryFee: t.entry_fee_usd, exitFee: t.exit_fee_usd }));
      const history = await suggestionHistory(db, { userId, candidateId: c.id, config: c.config, hash, budget: Number(c.initial_budget_usd), stake: Number(c.stake_usd), now });
      const stages = suggestionResearchChecks({ config: c.config, trades, budget: Number(c.initial_budget_usd), stake: Number(c.stake_usd), startedAt: Date.parse(c.started_at), now, pLoss90: null, history });
      const { error: saveError } = await db.from("suggestion_research_checks").insert({ user_id: userId, candidate_id: c.id, config_hash: hash, check_day: day, checked_at: new Date(now).toISOString(), stages: stages as unknown as Json });
      if (saveError && saveError.code !== "23505") throw new Error("Research checks could not be saved.");
      checked++;
    }
    return checked;
  } finally {
    const { error } = await db.from("suggestion_research_leases").update({ lease_token: null, lease_until: null }).eq("user_id", userId).eq("lease_token", token);
    if (error) console.error("[suggestion-research] lease release failed");
  }
}