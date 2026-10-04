/**
 * Collection performance: cumulative realised USD after fees per line,
 * folded from `fill` events. Pure. Returns aggregates only.
 */

import type { FillPayload } from "@/domain/fills";

export type LineId = "collection_paper" | "kraken_live" | "robinhood_live" | "mine_paper" | "mine_live";

export const RANGES = ["15m", "30m", "1h", "4h", "8h", "24h", "3d", "7d", "30d", "1y", "all"] as const;
export type RangeKey = (typeof RANGES)[number];
export const DEFAULT_RANGE: RangeKey = "7d";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const RANGE_MS: Record<RangeKey, number | null> = {
  "15m": 15 * MIN,
  "30m": 30 * MIN,
  "1h": HOUR,
  "4h": 4 * HOUR,
  "8h": 8 * HOUR,
  "24h": DAY,
  "3d": 3 * DAY,
  "7d": 7 * DAY,
  "30d": 30 * DAY,
  "1y": 365 * DAY,
  all: null,
};

/** Bucket width; 0 means raw fills. */
export const BUCKET_MS: Record<RangeKey, number> = {
  "15m": 0,
  "30m": 0,
  "1h": 0,
  "4h": 0,
  "8h": MIN,
  "24h": 5 * MIN,
  "3d": 15 * MIN,
  "7d": HOUR,
  "30d": 4 * HOUR,
  "1y": DAY,
  all: DAY,
};

export interface PerfPoint {
  readonly atMs: number;
  readonly cumUsd: number;
}

export interface PerfMarker {
  readonly atMs: number;
  readonly venue: string;
  readonly mode: "paper" | "live";
  readonly side: "buy" | "sell";
  readonly size: number;
  readonly price: number;
  readonly notionalUsd: number;
  readonly feeUsd: number;
  readonly realisedUsd: number | null;
  readonly cumUsd: number;
}

export interface PerfLine {
  readonly id: LineId;
  /** Cumulative realised USD at the window start. */
  readonly carryInUsd: number;
  readonly points: readonly PerfPoint[];
  readonly markers: readonly PerfMarker[];
  /** Fills in the window. */
  readonly fills: number;
  /** Fills ever on this line. */
  readonly totalFills: number;
}

export interface Window {
  readonly startMs: number;
  readonly endMs: number;
  readonly bucketMs: number;
}

export function windowFor(range: RangeKey, nowMs: number, earliestMs: number | null): Window {
  const span = RANGE_MS[range];
  const startMs = span === null ? (earliestMs ?? nowMs - 7 * DAY) : nowMs - span;
  return { startMs, endMs: nowMs, bucketMs: BUCKET_MS[range] };
}

const MAX_MARKERS = 400;

export function foldLine(id: LineId, fills: readonly FillPayload[], win: Window): PerfLine {
  const sorted = [...fills].sort((a, b) => Date.parse(a.filledAt) - Date.parse(b.filledAt));
  let cum = 0;
  let carryIn = 0;
  const markers: PerfMarker[] = [];
  const raw: PerfPoint[] = [];
  for (const f of sorted) {
    const t = Date.parse(f.filledAt);
    if (!Number.isFinite(t) || t > win.endMs) continue;
    cum += f.realisedUsd ?? 0;
    if (t < win.startMs) {
      carryIn = cum;
      continue;
    }
    markers.push({
      atMs: t,
      venue: f.venue,
      mode: f.mode,
      side: f.side,
      size: f.size,
      price: f.price,
      notionalUsd: f.notionalUsd,
      feeUsd: f.feeUsd,
      realisedUsd: f.realisedUsd ?? null,
      cumUsd: cum,
    });
    if (f.realisedUsd != null) raw.push({ atMs: t, cumUsd: cum });
  }
  let points: PerfPoint[] = raw;
  if (win.bucketMs > 0) {
    const byBucket = new Map<number, PerfPoint>();
    for (const p of raw) {
      const end = Math.min(win.endMs, Math.floor(p.atMs / win.bucketMs) * win.bucketMs + win.bucketMs);
      byBucket.set(end, { atMs: end, cumUsd: p.cumUsd });
    }
    points = [...byBucket.values()].sort((a, b) => a.atMs - b.atMs);
  }
  return {
    id,
    carryInUsd: carryIn,
    points,
    markers: markers.slice(-MAX_MARKERS),
    fills: markers.length,
    totalFills: sorted.length,
  };
}
