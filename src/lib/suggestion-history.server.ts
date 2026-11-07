import { historicalSuggestionConfig, replaySuggestionHistory, type HistoryPair, type SuggestionHistory } from "@/domain/suggestion-history";
import { configHash } from "@/domain/suggestion-research";
import { suggestionExitFamily, suggestionWalkForward } from "@/domain/suggestion-walk-forward";
import { readCandles, krakenPairRules, paperFees, TOURNAMENT_PAIRS, type Db } from "./paper-market.server";

/** Stored exact-pair bars and public rules only. No credential or order path. */
export async function suggestionHistory(db: Db, input: { userId: string; candidateId: string; config: unknown; hash: string; budget: number; stake: number; now: number }): Promise<SuggestionHistory> {
  const parsed = historicalSuggestionConfig.safeParse(input.config);
  const { data: first, error } = await db.from("suggestion_research_checks").select("checked_at").eq("user_id", input.userId).eq("candidate_id", input.candidateId).eq("config_hash", input.hash).order("checked_at").limit(1);
  if (error) throw new Error("The configuration's first research check could not be read.");
  const freezeAt = first?.[0] ? Date.parse(first[0].checked_at) : input.now;
  if (!parsed.success) return replaySuggestionHistory({ config: input.config, pairs: [], budget: input.budget, freezeAt, now: input.now, feeSource: "not read" });
  const [rules, fees] = await Promise.all([krakenPairRules(), paperFees(db, input.userId)]);
  // Bounded server batch. This is declared partial history, never a longest-series claim.
  const from = input.now - 45 * 86_400_000;
  const pairs = await Promise.all(TOURNAMENT_PAIRS.map(async (p): Promise<HistoryPair> => {
    const [minute, signal] = await Promise.all([readCandles(db, p.pair, 1, from), readCandles(db, p.pair, parsed.data.signal.tf, from)]);
    const r = rules.get(p.kraken);
    return { pair: p.pair, minute: minute.filter((b) => b.t + 60_000 <= input.now), signal: signal.filter((b) => b.t + parsed.data.signal.tf * 60_000 <= input.now),
      rules: r ?? { orderMin: NaN, costMin: null, tick: NaN }, costs: { stakeUsd: input.stake, takerFee: fees.taker(p.kraken), makerFee: fees.maker(p.kraken), slippageBps: 10 } };
  }));
  const result = replaySuggestionHistory({ config: input.config, pairs, budget: input.budget, freezeAt, now: input.now, feeSource: fees.source });
  result.walkForward = await suggestionWalkForward({ configs: suggestionExitFamily(input.config), pairs,
    budget: input.budget, freezeAt, now: input.now, feeSource: fees.source });
  result.reasons.push("Bounded check: up to 45 days of exact Kraken pairs; 10 bps assumed taker slippage. Missing bars block rather than being filled.");
  result.evidenceHash = await configHash({ version: result.version, config: input.config, budget: input.budget, freezeAt, pairs, familyHash: result.walkForward.familyHash });
  return result;
}