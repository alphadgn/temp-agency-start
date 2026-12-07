/**
 * Liquidation cluster projection. Standard leverage bands on recent prices,
 * scaled by open interest and tilted by funding. An estimate, not a tape of
 * real liquidations.
 */

export const LEVERAGE_BANDS = [5, 10, 25, 50, 100] as const;

export interface LiqCluster {
  readonly price: number;
  readonly side: "long" | "short";
  readonly weight: number;
}

export interface ClusterRead {
  readonly source: "projection" | "coinglass";
  readonly label: string;
  readonly clusters: readonly LiqCluster[];
  readonly above: LiqCluster | null;
  readonly below: LiqCluster | null;
}

const PROJECTION_LABEL =
  "Projection from Kraken Futures open interest, funding and price. Not exchange liquidations.";
const COINGLASS_LABEL = "Coinglass liquidation heatmap.";

/** Longs liquidate below the entry. Shorts liquidate above it. No maintenance buffer. */
export function liquidationPrice(entry: number, leverage: number, side: "long" | "short"): number | null {
  if (!(entry > 0) || !(leverage > 1)) return null;
  const distance = 1 / leverage;
  return side === "long" ? entry * (1 - distance) : entry * (1 + distance);
}

export function projectLiquidationClusters(input: {
  readonly prices: readonly number[];
  readonly openInterest: number | null;
  readonly fundingRate: number | null;
}): ClusterRead {
  const prices = input.prices.filter((price) => price > 0).slice(-60);
  const scale = input.openInterest !== null && input.openInterest > 0 ? input.openInterest : 1;
  const funding = input.fundingRate ?? 0;
  const longTilt = funding > 0 ? 1.5 : 1;
  const shortTilt = funding < 0 ? 1.5 : 1;
  const buckets = new Map<string, LiqCluster>();
  for (const entry of prices) {
    const step = entry * 0.005;
    for (const leverage of LEVERAGE_BANDS) {
      for (const side of ["long", "short"] as const) {
        const raw = liquidationPrice(entry, leverage, side);
        if (raw === null) continue;
        const price = Math.round(raw / step) * step;
        const key = `${side}:${price}`;
        const weight = (scale / prices.length / LEVERAGE_BANDS.length) * (side === "long" ? longTilt : shortTilt);
        const prior = buckets.get(key);
        buckets.set(key, { price, side, weight: (prior?.weight ?? 0) + weight });
      }
    }
  }
  return finish(PROJECTION_LABEL, "projection", [...buckets.values()]);
}

function numberish(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Accepts a list of price levels. Unrecognised payloads return null so the projection stays. */
export function clustersFromCoinglass(payload: unknown): LiqCluster[] | null {
  const root = asRecord(payload);
  const data = asRecord(root?.["data"]) ?? root;
  const list = data?.["levels"] ?? data?.["list"] ?? data?.["data"] ?? root?.["levels"];
  if (!Array.isArray(list) || list.length === 0) return null;
  const clusters: LiqCluster[] = [];
  for (const row of list) {
    const item = asRecord(row);
    if (!item) continue;
    const price = numberish(item["price"] ?? item["liqPrice"] ?? item["liquidationPrice"]);
    const usd = numberish(item["usd"] ?? item["liq"] ?? item["amount"] ?? item["size"] ?? item["vol"]);
    const sideRaw = String(item["side"] ?? item["type"] ?? "").toLowerCase();
    if (price === null || price <= 0 || usd === null || usd <= 0) continue;
    const side = sideRaw.includes("short") ? "short" : sideRaw.includes("long") ? "long" : usd >= 0 ? "long" : "short";
    clusters.push({ price, side, weight: Math.abs(usd) });
  }
  return clusters.length ? clusters : null;
}

export function coinglassClusters(payload: unknown): ClusterRead | null {
  const clusters = clustersFromCoinglass(payload);
  if (!clusters) return null;
  return finish(COINGLASS_LABEL, "coinglass", clusters);
}

function finish(label: string, source: ClusterRead["source"], clusters: LiqCluster[]): ClusterRead {
  const merged = clusters.filter((cluster) => cluster.weight > 0 && cluster.price > 0);
  return {
    source,
    label,
    clusters: merged,
    above: null,
    below: null,
  };
}

function nearestOnSide(clusters: readonly LiqCluster[], price: number, side: "above" | "below"): LiqCluster | null {
  const pool = clusters.filter((cluster) => (side === "above" ? cluster.price > price : cluster.price < price));
  if (!pool.length) return null;
  const weights = [...pool.map((cluster) => cluster.weight)].sort((a, b) => a - b);
  const rank = weights[Math.min(weights.length - 1, Math.floor(weights.length * 0.75))] ?? 0;
  const large = pool.filter((cluster) => cluster.weight >= rank);
  const chosen = large.length ? large : pool;
  return side === "above"
    ? chosen.reduce((best, cluster) => (cluster.price < best.price ? cluster : best))
    : chosen.reduce((best, cluster) => (cluster.price > best.price ? cluster : best));
}

/** Nearest large cluster on each side. Large means weight at or above that side's 75th percentile. */
export function nearestLiquidationClusters(price: number | null, read: ClusterRead | null): ClusterRead | null {
  if (!read) return null;
  if (price === null || !(price > 0) || read.clusters.length === 0) return { ...read, above: null, below: null };
  return {
    ...read,
    above: nearestOnSide(read.clusters, price, "above"),
    below: nearestOnSide(read.clusters, price, "below"),
  };
}

/**
 * The documented cascade: OI down more than 5% in 15 minutes, a move larger
 * than 3 ATR, and a spread wider than 3× the median of stored spreads.
 * A positive flag requires the spread sample. Missing spread history cannot
 * confirm the cascade.
 */
export function liquidationCascade(args: {
  readonly oiThen: number;
  readonly oiNow: number;
  readonly ret15mAbs: number;
  readonly atr15m: number;
  readonly spreadNow: number | null;
  readonly spreadHistory: readonly number[];
}): number | null {
  const { oiThen, oiNow, ret15mAbs, atr15m, spreadNow, spreadHistory } = args;
  if (!(oiThen > 0) || !(atr15m > 0)) return null;
  const oiLeg = (oiNow - oiThen) / oiThen < -0.05;
  const moveLeg = ret15mAbs > 3 * atr15m;
  if (!oiLeg || !moveLeg) return 0;
  const history = spreadHistory.filter((value) => value > 0);
  if (spreadNow === null || !(spreadNow > 0) || history.length < 5) return null;
  const sorted = [...history].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  if (!(median > 0)) return null;
  return spreadNow > 3 * median ? 1 : 0;
}
