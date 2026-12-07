/**
 * Once-per-cycle public reads for the Researcher. No key, no credential,
 * no order. A failed feed becomes a null and is reported as not checked.
 */
import {
  parseBtcDominance,
  parseFearGreed,
  parseStablecoinPage,
  type DominanceRead,
  type FearGreedRead,
  type StablecoinCapRead,
} from "@/domain/researcher-public";

const FEAR_GREED_URL = "https://api.alternative.me/fng/?limit=1";
const DOMINANCE_URL = "https://api.coingecko.com/api/v3/global";
const STABLECOIN_URL =
  "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&category=stablecoins&order=market_cap_desc&per_page=100&page=1";
export const STABLECOIN_PAGE_CAP = 100;

export interface ResearcherCyclePublic {
  readonly fearGreed: FearGreedRead | null;
  readonly btcDominance: DominanceRead | null;
  readonly stablecoins: StablecoinCapRead | null;
}

export async function readResearcherCycle(
  fetchImpl: typeof fetch = fetch,
): Promise<ResearcherCyclePublic> {
  const [fearGreed, dominance, stables] = await Promise.all([
    readJson(FEAR_GREED_URL, fetchImpl),
    readJson(DOMINANCE_URL, fetchImpl),
    readJson(STABLECOIN_URL, fetchImpl),
  ]);
  return {
    fearGreed: parseFearGreed(fearGreed),
    btcDominance: parseBtcDominance(dominance),
    stablecoins: parseStablecoinPage(stables, STABLECOIN_PAGE_CAP),
  };
}

async function readJson(url: string, fetchImpl: typeof fetch): Promise<unknown | null> {
  try {
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(8000),
      headers: { accept: "application/json" },
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}
