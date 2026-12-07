/**
 * Parsers for public cycle feeds the Researcher may cite.
 * A shape that does not match returns null. No number is filled in.
 */

export interface FearGreedRead {
  readonly value: number;
  readonly classification: string;
  /** Unix seconds published by the feed. */
  readonly publishedAt: number;
}

export interface DominanceRead {
  readonly btcPct: number;
  /** Unix seconds from the payload when present. */
  readonly publishedAt: number | null;
}

export interface StablecoinCapRead {
  readonly usd: number;
  readonly coins: number;
  /** True when the page length hit the requested cap, so smaller coins are omitted. */
  readonly truncated: boolean;
  readonly publishedAt: string | null;
}

export function parseFearGreed(payload: unknown): FearGreedRead | null {
  const data = record(payload)?.["data"];
  const row = Array.isArray(data) ? record(data[0]) : null;
  if (!row) return null;
  const value = Number(row["value"]);
  const classification = row["value_classification"];
  const publishedAt = Number(row["timestamp"]);
  if (!Number.isFinite(value) || value < 0 || value > 100) return null;
  if (typeof classification !== "string" || classification.trim().length === 0) return null;
  if (!Number.isFinite(publishedAt) || publishedAt <= 0) return null;
  return { value, classification: classification.trim(), publishedAt };
}

export function parseBtcDominance(payload: unknown): DominanceRead | null {
  const data = record(record(payload)?.["data"]);
  const pct = record(data?.["market_cap_percentage"]);
  const btc = Number(pct?.["btc"]);
  if (!Number.isFinite(btc) || btc <= 0 || btc > 100) return null;
  const updated = Number(data?.["updated_at"]);
  return { btcPct: btc, publishedAt: Number.isFinite(updated) && updated > 0 ? updated : null };
}

/** Sum of one CoinGecko stablecoin-category page. An empty page is null, not zero. */
export function parseStablecoinPage(payload: unknown, pageCap: number): StablecoinCapRead | null {
  if (!Array.isArray(payload) || payload.length === 0 || pageCap < 1) return null;
  let usd = 0;
  let coins = 0;
  let publishedAt: string | null = null;
  for (const row of payload) {
    const cap = Number(record(row)?.["market_cap"]);
    if (!Number.isFinite(cap) || cap < 0) continue;
    usd += cap;
    coins += 1;
    const at = record(row)?.["last_updated"];
    if (typeof at === "string" && (publishedAt === null || at > publishedAt)) publishedAt = at;
  }
  if (coins === 0) return null;
  return { usd, coins, truncated: payload.length >= pageCap, publishedAt };
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
