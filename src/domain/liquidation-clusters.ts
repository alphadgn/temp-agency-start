/**
 * Liquidation cluster projection. An estimate from price, open interest and
 * funding across standard leverage bands. Not observed liquidations.
 * The cascade proxy's spread leg uses stored spread history.
 */

import { liquidationProxy } from "@/domain/market-signals";

export const LEVERAGE_BANDS = [5, 10, 25, 50, 100] as const;
const BAND_SHARE: Record<(typeof LEVERAGE_BANDS)[number], number> = { 5: 0.1, 10: 0.25, 25: 0.35, 50: 0.2, 100: 0.1 };

export type LiquidationSource = "projection" | "coinglass";

export interface LiquidationCluster {
  readonly side: "long" | "short";
  readonly leverage: number;
  readonly price: number;
  readonly weight: number;
}

export interface LiquidationProjection {
  readonly source: LiquidationSource;
  readonly label: string;
  readonly clusters: readonly LiquidationCluster[];
  readonly above: LiquidationCluster | null;
  readonly below: LiquidationCluster | null;
}

const PROJECTION_LABEL = "Projection from open interest, funding and leverage bands (5x, 10x, 25x, 50x, 100x). Not observed liquidations.";
const COINGLASS_LABEL = "Coinglass liquidation heatmap. Observed heatmap, not the leverage-band projection.";

function median(values: readonly number[]): number | null {
  const xs = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 === 1 ? xs[mid]! : (xs[mid - 1]! + xs[mid]!) / 2;
}

export function projectLiquidationClusters(input: {
  readonly price: number;
  readonly openInterest: number | null;
  readonly fundingRate: number | null;
  readonly recentPrices: readonly number[];
}): LiquidationProjection {
  const price = input.price;
  if (!(price > 0)) return { source: "projection", label: PROJECTION_LABEL, clusters: [], above: null, below: null };
  const entries = input.recentPrices.filter((value) => value > 0).slice(-12);
  const anchors = entries.length > 0 ? entries : [price];
  const oi = input.openInterest !== null && input.openInterest > 0 ? input.openInterest : 1;
  const tilt = Math.max(-0.5, Math.min(0.5, (input.fundingRate ?? 0) * 500));
  const longMul = 1 + tilt;
  const shortMul = 1 - tilt;
  const bins = new Map<string, LiquidationCluster>();
  for (const entry of anchors) {
    for (const leverage of LEVERAGE_BANDS) {
      const share = BAND_SHARE[leverage] / anchors.length;
      const longPrice = entry * (1 - 1 / leverage);
      const shortPrice = entry * (1 + 1 / leverage);
      addBin(bins, "long", leverage, longPrice, oi * share * longMul, price);
      addBin(bins, "short", leverage, shortPrice, oi * share * shortMul, price);
    }
  }
  const clusters = [...bins.values()].filter((cluster) => cluster.weight > 0 && cluster.price > 0).sort((a, b) => b.weight - a.weight);
  return { source: "projection", label: PROJECTION_LABEL, clusters, ...nearestLarge(clusters, price) };
}

function addBin(bins: Map<string, LiquidationCluster>, side: "long" | "short", leverage: number, level: number, weight: number, price: number) {
  if (!(level > 0) || !(weight > 0)) return;
  const width = price * 0.005;
  const bucket = Math.round(level / width) * width;
  const key = `${side}:${Math.round(bucket)}`;
  const prior = bins.get(key);
  if (!prior) bins.set(key, { side, leverage, price: bucket, weight });
  else bins.set(key, { ...prior, weight: prior.weight + weight, leverage: prior.weight >= weight ? prior.leverage : leverage });
}

function nearestLarge(clusters: readonly LiquidationCluster[], price: number): { above: LiquidationCluster | null; below: LiquidationCluster | null } {
  if (clusters.length === 0) return { above: null, below: null };
  const floor = median(clusters.map((cluster) => cluster.weight)) ?? 0;
  const large = clusters.filter((cluster) => cluster.weight >= floor);
  const pool = large.length > 0 ? large : clusters;
  let above: LiquidationCluster | null = null;
  let below: LiquidationCluster | null = null;
  for (const cluster of pool) {
    if (cluster.price > price && (above === null || cluster.price < above.price)) above = cluster;
    if (cluster.price < price && (below === null || cluster.price > below.price)) below = cluster;
  }
  return { above, below };
}

/** Map a Coinglass-style heatmap. Null when the body is not usable, so the projection stays. */
export function parseCoinglassHeatmap(body: unknown): LiquidationProjection | null {
  const rows = heatmapRows(body);
  if (!rows || rows.length === 0) return null;
  const clusters: LiquidationCluster[] = [];
  for (const row of rows) {
    if (row.longUsd > 0) clusters.push({ side: "long", leverage: 0, price: row.price, weight: row.longUsd });
    if (row.shortUsd > 0) clusters.push({ side: "short", leverage: 0, price: row.price, weight: row.shortUsd });
  }
  if (clusters.length === 0) return null;
  const price = rows.reduce((sum, row) => sum + row.price, 0) / rows.length;
  const sorted = [...clusters].sort((a, b) => b.weight - a.weight);
  return { source: "coinglass", label: COINGLASS_LABEL, clusters: sorted, ...nearestLarge(sorted, price) };
}

function heatmapRows(body: unknown): { price: number; longUsd: number; shortUsd: number }[] | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const list = Array.isArray(body) ? body : Array.isArray(record["data"]) ? record["data"] : null;
  if (!list) return null;
  const rows: { price: number; longUsd: number; shortUsd: number }[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const price = numberOf(row["price"] ?? row["liqPrice"] ?? row["priceLevel"]);
    const longUsd = numberOf(row["longUsd"] ?? row["longVolUsd"] ?? row["long"] ?? row["buy"]);
    const shortUsd = numberOf(row["shortUsd"] ?? row["shortVolUsd"] ?? row["short"] ?? row["sell"]);
    if (price === null || price <= 0) continue;
    if ((longUsd ?? 0) <= 0 && (shortUsd ?? 0) <= 0) continue;
    rows.push({ price, longUsd: longUsd ?? 0, shortUsd: shortUsd ?? 0 });
  }
  return rows;
}

function numberOf(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

/**
 * Cascade proxy with the documented spread leg. OI and the 15-minute move
 * still come from `liquidationProxy`. A missing spread history cannot confirm
 * a cascade (null). A quiet book keeps the flag off even when OI and range fire.
 */
export function cascadeWithSpread(input: {
  readonly oiThen: number;
  readonly oiNow: number;
  readonly ret15mAbs: number;
  readonly atr15m: number;
  readonly spreadPct: number | null;
  readonly spreadHistory: readonly number[];
}): number | null {
  const base = liquidationProxy(input.oiThen, input.oiNow, input.ret15mAbs, input.atr15m);
  if (base === null) return null;
  if (base === 0) return 0;
  if (input.spreadPct === null || input.spreadHistory.length < 5) return null;
  const typical = median(input.spreadHistory);
  if (typical === null || !(typical > 0)) return null;
  return input.spreadPct > typical * 3 ? 1 : 0;
}
