/**
 * Strategy-knowledge topics. Pending rows are research requests, not orders.
 * The seed is the decided desks. The watchlist adds one Kraken spot row per coin.
 */
import { SCAN_CHECKLIST } from "@/domain/scan-checklist-config";
import { WATCHLIST } from "@/domain/scan-watchlist";

export interface KnowledgeTopic {
  readonly venue: string;
  readonly coin: string;
  readonly tradingType: string;
}

/** Desk-level seeds. An empty coin is the venue and type, not one market. */
export const KNOWLEDGE_SEED: readonly KnowledgeTopic[] = [
  { venue: "kraken", coin: "", tradingType: "spot" },
  { venue: "kraken", coin: "", tradingType: "margin" },
  { venue: "robinhood", coin: "", tradingType: "stocks" },
  { venue: "robinhood", coin: "", tradingType: "options" },
  { venue: "kalshi", coin: "", tradingType: "event" },
];

export function watchlistKnowledgeTopics(): KnowledgeTopic[] {
  return WATCHLIST.map((pair) => ({ venue: "kraken", coin: pair.asset, tradingType: "spot" }));
}

export function declaredKnowledgeTopics(): KnowledgeTopic[] {
  return [...KNOWLEDGE_SEED, ...watchlistKnowledgeTopics()];
}

export function topicKey(topic: KnowledgeTopic): string {
  return `${topic.venue}\n${topic.coin}\n${topic.tradingType}`;
}

/** Topics in `declared` that are not already stored. Existing research is left alone. */
export function missingKnowledgeTopics(
  existing: readonly KnowledgeTopic[],
  declared: readonly KnowledgeTopic[],
): KnowledgeTopic[] {
  const have = new Set(existing.map(topicKey));
  const seen = new Set<string>();
  const missing: KnowledgeTopic[] = [];
  for (const topic of declared) {
    const key = topicKey(topic);
    if (have.has(key) || seen.has(key)) continue;
    if (!topic.venue.trim() || !topic.tradingType.trim()) continue;
    seen.add(key);
    missing.push({
      venue: topic.venue.trim(),
      coin: topic.coin.trim(),
      tradingType: topic.tradingType.trim(),
    });
  }
  return missing;
}

/**
 * A new holder setup becomes one pending topic. The database trigger uses
 * the same venue, coin and type rules. Unknown sources add nothing.
 */
export function topicFromSetup(source: string, config: unknown): KnowledgeTopic | null {
  const record = config && typeof config === "object" ? (config as Record<string, unknown>) : {};
  const limitsRaw = record["limits"];
  const walletRaw = record["wallet"];
  const limits =
    limitsRaw && typeof limitsRaw === "object" ? (limitsRaw as Record<string, unknown>) : {};
  const wallet =
    walletRaw && typeof walletRaw === "object" ? (walletRaw as Record<string, unknown>) : {};
  const asset = stringOf(limits["asset"]) || stringOf(wallet["asset"]) || stringOf(record["asset"]);
  if (source === "kraken" || source === "robinhood")
    return { venue: source, coin: asset, tradingType: "spot" };
  if (source === "kalshi") return { venue: "kalshi", coin: asset, tradingType: "event" };
  const walletType = stringOf(wallet["type"]);
  if (source === "user" && walletType)
    return { venue: "wallet", coin: asset, tradingType: walletType };
  return null;
}

export function knowledgeResearchDue(status: string, updatedAt: string, now: number): boolean {
  if (status === "pending") return true;
  const at = Date.parse(updatedAt);
  if (!Number.isFinite(at)) return true;
  return now - at >= SCAN_CHECKLIST.knowledge.researchIntervalMs;
}

function stringOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
