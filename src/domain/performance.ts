/**
 * Collection performance: cumulative realised USD after fees per line,
 * folded from `fill` events. Pure. Returns aggregates only.
 */

import type { FillPayload } from "@/domain/fills";
import { applyFill as applyLotFill, markKeyOfLot, type LotBook as Book } from "@/domain/fills";


export type LineId = "collection_paper" | "collection_live" | "kraken_live" | "robinhood_live" | "mine_paper" | "mine_live";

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
  /** "short" on PAPER short fills: the sell opens the short, the buy covers it. */
  readonly position?: "short";
}

/** How a marker reads: BUY, SELL, SHORT (paper short opened) or COVER (paper short bought back). */
export function markerSideLabel(m: Pick<PerfMarker, "side" | "position">): string {
  if (m.position === "short") return m.side === "sell" ? "SHORT" : "COVER";
  return m.side.toUpperCase();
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
      ...(f.position === "short" ? { position: "short" as const } : {}),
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

/* ------------------------------------------------------- unrealised P&L */


export interface MarkSeries {
  /** Plain words: where these prices come from. */
  readonly source: string;
  /** Sorted by time. Each is a real venue price at that time. */
  readonly points: readonly { atMs: number; price: number }[];
}

/** Key is `${venue}:${symbol}` exactly as recorded on the fill. */
export type Marks = ReadonlyMap<string, MarkSeries>;

export interface TotalPoint extends PerfPoint {
  readonly realisedUsd: number;
  readonly unrealisedUsd: number;
  readonly open: number;
  /** Open positions with no price at or before this time: excluded, not guessed. */
  readonly unpriced: number;
  /** Mark older than the gap allowed for this range: carried, flagged. */
  readonly stale: boolean;
  readonly markSource: string | null;
  readonly markAtMs: number | null;
}

export interface TotalLine extends PerfLine {
  readonly totals: readonly TotalPoint[];
  readonly current: TotalPoint;
}

function markAt(s: MarkSeries | undefined, t: number): { atMs: number; price: number } | null {
  if (!s) return null;
  let best: { atMs: number; price: number } | null = null;
  for (const p of s.points) {
    if (p.atMs > t) break;
    best = p;
  }
  return best;
}

/** Unrealised USD of every open lot at time t, marked at the venue price less the estimated closing fee. */
export function valueBook(book: Book, marks: Marks, t: number, closeFeeRate: number, maxGapMs: number) {
  let unrealised = 0;
  let open = 0;
  let unpriced = 0;
  let stale = false;
  let source: string | null = null;
  let markAtMs: number | null = null;
  for (const [key, lots] of book) {
    const size = lots.reduce((s, l) => s + l.size, 0);
    if (size <= 1e-12) continue;
    open += 1;
    const series = marks.get(markKeyOfLot(key));
    const m = markAt(series, t);
    if (!m) {
      unpriced += 1;
      continue;
    }
    if (t - m.atMs > maxGapMs) stale = true;
    const cost = lots.reduce((s, l) => s + l.size * l.unitCostUsd, 0);
    // A paper short gains when the price falls: proceeds kept minus the cost to cover now.
    unrealised += lots[0]?.short ? cost - size * m.price * (1 + closeFeeRate) : size * m.price * (1 - closeFeeRate) - cost;
    source = series!.source;
    markAtMs = markAtMs === null ? m.atMs : Math.min(markAtMs, m.atMs);
  }
  return { unrealised, open, unpriced, stale, source, markAtMs };
}

/**
 * Total = cumulative realised after fees + unrealised of open FIFO lots,
 * sampled on the range's grid (or 120 even steps for raw ranges) plus every
 * fill time, plus the window end, which uses the latest quote.
 */
export function foldTotalLine(
  id: LineId,
  fills: readonly FillPayload[],
  win: Window,
  marks: Marks,
  closeFeeRate: number,
): TotalLine {
  const base = foldLine(id, fills, win);
  const sorted = [...fills]
    .filter((f) => Number.isFinite(Date.parse(f.filledAt)))
    .sort((a, b) => Date.parse(a.filledAt) - Date.parse(b.filledAt));
  const step = win.bucketMs > 0 ? win.bucketMs : Math.max(1000, (win.endMs - win.startMs) / 120);
  const samples = new Set<number>([win.startMs, win.endMs]);
  const first = Math.ceil(win.startMs / step) * step;
  for (let t = first, n = 0; t < win.endMs && n < 900; t += step, n++) samples.add(t);
  for (const f of sorted) {
    const t = Date.parse(f.filledAt);
    if (t >= win.startMs && t <= win.endMs) samples.add(t);
  }
  const times = [...samples].sort((a, b) => a - b);
  const book: Book = new Map();
  let realised = 0;
  let i = 0;
  const maxGap = Math.max(2 * step, 30 * 60_000);
  const totals: TotalPoint[] = [];
  for (const t of times) {
    while (i < sorted.length && Date.parse(sorted[i]!.filledAt) <= t) {
      const f = sorted[i]!;
      const r = applyLotFill(book, f);
      realised += f.realisedUsd ?? r ?? 0;
      i++;
    }
    const v = valueBook(book, marks, t, closeFeeRate, maxGap);
    totals.push({
      atMs: t,
      cumUsd: realised + v.unrealised,
      realisedUsd: realised,
      unrealisedUsd: v.unrealised,
      open: v.open,
      unpriced: v.unpriced,
      stale: v.stale,
      markSource: v.source,
      markAtMs: v.markAtMs,
    });
  }
  // Markers sit on the total line.
  const totalAt = (t: number) => {
    let v = totals[0]?.cumUsd ?? 0;
    for (const p of totals) {
      if (p.atMs > t) break;
      v = p.cumUsd;
    }
    return v;
  };
  return {
    ...base,
    carryInUsd: totals[0]?.cumUsd ?? 0,
    points: totals.slice(1).map((p) => ({ atMs: p.atMs, cumUsd: p.cumUsd })),
    markers: base.markers.map((m) => ({ ...m, cumUsd: totalAt(m.atMs) })),
    totals,
    current: totals[totals.length - 1]!,
  };
}
