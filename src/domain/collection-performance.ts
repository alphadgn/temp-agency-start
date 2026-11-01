/**
 * The public collection chart: holders' collective performance, built only
 * from TEMPs in the collection and never identifiable down to one TEMP or
 * holder. Pure. The server feeds it scoped rows; it returns aggregates only.
 */

import type { FillPayload } from "@/domain/fills";
import { TEMP_TOTAL_SUPPLY } from "@/domain/chain";
import { foldTotalLine, type LineId, type Marks, type Window } from "@/domain/performance";

export const MIN_TEMPS = 3;
export const MIN_HOLDERS = 2;
/** Public buckets are never narrower than this, so one trade can't be isolated by time. */
export const MIN_PUBLIC_BUCKET_MS = 5 * 60_000;

export interface ScopedFill {
  readonly tempId: number;
  /** Opaque holder key; never leaves the server. */
  readonly holder: string;
  readonly fill: FillPayload;
}

export interface ScopeRow {
  readonly userId: string;
  readonly tempId: unknown;
  readonly fill: FillPayload | null;
}

/**
 * The one collection filter. A row counts only when its TEMP is in the
 * collection, its holder has a verified linked wallet, the TEMP was hired by
 * that holder through the guarded (on-chain checked) path, and it is not a
 * test or seed row.
 */
export function inCollection(
  row: ScopeRow,
  linkedUsers: ReadonlySet<string>,
  hired: ReadonlySet<string>,
): row is ScopeRow & { tempId: number; fill: FillPayload } {
  const t = row.tempId;
  if (typeof t !== "number" || !Number.isInteger(t) || t < 1 || t > TEMP_TOTAL_SUPPLY) return false;
  if (!row.fill) return false;
  if (!linkedUsers.has(row.userId)) return false;
  if (!hired.has(`${row.userId}:${t}`)) return false;
  const tag = `${row.fill.tradeId} ${row.fill.orderId}`.toLowerCase();
  if (/\b(test|seed|fixture|demo)\b/.test(tag)) return false;
  return true;
}

export type Count = number | "<3";
const mask = (n: number): Count => (n >= MIN_TEMPS ? n : "<3");

export interface PublicBucket {
  readonly atMs: number;
  readonly totalUsd: number;
  readonly realisedUsd: number;
  readonly unrealisedUsd: number;
  readonly temps: Count;
  readonly fills: number;
}

export type PublicLine =
  | { readonly id: LineId; readonly published: true; readonly carryInUsd: number; readonly buckets: readonly PublicBucket[]; readonly movement: boolean }
  | { readonly id: LineId; readonly published: false; readonly reason: "no_trades" | "not_enough_holders" };

export function publicWindow(win: Window): Window {
  return { ...win, bucketMs: Math.max(win.bucketMs, MIN_PUBLIC_BUCKET_MS) };
}

export function aggregatePublicLine(
  id: LineId,
  rows: readonly ScopedFill[],
  winIn: Window,
  marks: Marks,
  closeFeeRate: number,
): PublicLine {
  const win = publicWindow(winIn);
  const upToEnd = rows.filter((r) => Date.parse(r.fill.filledAt) <= win.endMs);
  if (upToEnd.length === 0) return { id, published: false, reason: "no_trades" };
  const temps = new Set(upToEnd.map((r) => r.tempId));
  const holders = new Set(upToEnd.map((r) => r.holder));
  if (temps.size < MIN_TEMPS || holders.size < MIN_HOLDERS) return { id, published: false, reason: "not_enough_holders" };

  const line = foldTotalLine(id, upToEnd.map((r) => r.fill), win, marks, closeFeeRate);
  // Only grid times: never a fill's own timestamp.
  const step = win.bucketMs;
  const grid = new Set<number>([win.startMs, win.endMs]);
  for (let t = Math.ceil(win.startMs / step) * step; t < win.endMs; t += step) grid.add(t);
  const pts = line.totals.filter((p) => grid.has(p.atMs));
  const [start, ...rest] = pts;
  if (!start) return { id, published: false, reason: "no_trades" };

  const sorted = [...upToEnd].sort((a, b) => Date.parse(a.fill.filledAt) - Date.parse(b.fill.filledAt));
  const at = (r: ScopedFill) => Date.parse(r.fill.filledAt);
  /** TEMP|holder pairs with an open lot at time t: their marks can move the line after t. */
  const openAt = (t: number): Set<string> => {
    const q = new Map<string, number>();
    for (const r of sorted) {
      if (at(r) > t) break;
      const k = `${r.tempId}|${r.holder}|${r.fill.symbol}`;
      q.set(k, (q.get(k) ?? 0) + (r.fill.side === "buy" ? r.fill.size : -r.fill.size));
    }
    const out = new Set<string>();
    for (const [k, v] of q) if (v > 1e-12) out.add(k.split("|").slice(0, 2).join("|"));
    return out;
  };
  /** Who moved the line in (a, b]: fills inside, plus anything open at a. */
  const movers = (a: number, b: number): Set<string> => {
    const m = openAt(a);
    for (const r of sorted) if (at(r) > a && at(r) <= b) m.add(`${r.tempId}|${r.holder}`);
    return m;
  };
  const crowdOk = (m: Set<string>) => {
    const t = new Set<string>(), h = new Set<string>();
    for (const k of m) { const [tt, hh] = k.split("|"); t.add(tt!); h.add(hh!); }
    return t.size >= MIN_TEMPS && h.size >= MIN_HOLDERS;
  };

  const before = sorted.filter((r) => at(r) <= start.atMs);
  const startTemps = new Set(before.map((r) => r.tempId));
  const startHolders = new Set(before.map((r) => r.holder));
  const carryOk = startTemps.size >= MIN_TEMPS && startHolders.size >= MIN_HOLDERS;

  // Differencing guard: the change across the window must itself come from a crowd.
  const last = rest[rest.length - 1];
  const windowMovers = last ? movers(start.atMs, last.atMs) : new Set<string>();
  if (windowMovers.size > 0 && !crowdOk(windowMovers)) {
    if (!carryOk) return { id, published: false, reason: "not_enough_holders" };
    return { id, published: true, carryInUsd: start.cumUsd, buckets: [], movement: false };
  }

  const cumTemps = new Set(startTemps);
  let i = before.length;
  const out: PublicBucket[] = [];
  const bucketMovers: Set<string>[] = [];
  let pendFrom = start.atMs;
  let pendFills = 0;
  for (const p of rest) {
    while (i < sorted.length && at(sorted[i]!) <= p.atMs) {
      cumTemps.add(sorted[i++]!.tempId);
      pendFills++;
    }
    const m = movers(pendFrom, p.atMs);
    if (m.size > 0 && !crowdOk(m)) continue; // merge forward
    out.push({ atMs: p.atMs, totalUsd: p.cumUsd, realisedUsd: p.realisedUsd, unrealisedUsd: p.unrealisedUsd, temps: mask(cumTemps.size), fills: pendFills });
    bucketMovers.push(m);
    pendFrom = p.atMs;
    pendFills = 0;
  }
  if (last && pendFrom < last.atMs) {
    // Trailing small group: merge backward until its movers form a crowd.
    let m = movers(pendFrom, last.atMs);
    while (out.length > 0 && !crowdOk(m)) {
      const prev = out.pop()!;
      for (const k of bucketMovers.pop()!) m.add(k);
      pendFills += prev.fills;
    }
    if (crowdOk(m) || m.size === 0) {
      out.push({ atMs: last.atMs, totalUsd: last.cumUsd, realisedUsd: last.realisedUsd, unrealisedUsd: last.unrealisedUsd, temps: mask(cumTemps.size), fills: pendFills });
    }
  }
  // A carry-in built from too few TEMPs or holders would expose them: start from the first published bucket's level instead.
  const carryInUsd = startTemps.size === 0 || carryOk ? start.cumUsd : (out[0]?.totalUsd ?? 0);
  return { id, published: true, carryInUsd, buckets: out, movement: true };
}

// ---------------------------------------------------------------------------
// Collection totals: one LIVE line and one PAPER line (never summed together).

/** Below this many holders in a mode, the line is a small cohort. */
export const MIN_PUBLIC_HOLDERS = 3;
/** A small-cohort line is never sampled finer than this. */
export const SMALL_COHORT_BUCKET_MS = 60 * 60_000;

export interface TotalBucket {
  readonly atMs: number;
  readonly totalUsd: number;
  readonly realisedUsd: number;
  readonly unrealisedUsd: number;
}

export type CollectionTotal =
  | {
      readonly id: "collection_live" | "collection_paper";
      readonly published: true;
      /** Exact only at 3 or more; "<3" otherwise, so a cohort of 1 or 2 is never stated. */
      readonly holders: number | "<3";
      readonly carryInUsd: number;
      readonly buckets: readonly TotalBucket[];
      readonly movement: boolean;
    }
  | {
      readonly id: "collection_live" | "collection_paper";
      readonly published: false;
      readonly reason: "no_trades" | "small_cohort_not_agreed" | "not_enough_holders";
    };

/**
 * One mode's collection total (realised plus open, from first trade).
 * - 3 or more holders: the crowd-guarded public line (`aggregatePublicLine`).
 * - Fewer than 3: shown only when every holder in it has agreed to be shown
 *   (`shown`), at hourly-or-coarser points, with no fill or TEMP counts and the
 *   holder count masked as "<3". Otherwise withheld, because the line would be
 *   one or two people's P&L.
 * Venue splits are never made here; the server adds them only for venues with
 * 3 or more holders.
 */
export function aggregateCollectionTotal(
  id: "collection_live" | "collection_paper",
  rows: readonly ScopedFill[],
  winIn: Window,
  marks: Marks,
  closeFeeRate: number,
  shown: ReadonlySet<string>,
): CollectionTotal {
  const upToEnd = rows.filter((r) => Date.parse(r.fill.filledAt) <= winIn.endMs);
  if (upToEnd.length === 0) return { id, published: false, reason: "no_trades" };
  const holders = new Set(upToEnd.map((r) => r.holder));
  if (holders.size >= MIN_PUBLIC_HOLDERS) {
    const l = aggregatePublicLine(id, upToEnd, winIn, marks, closeFeeRate);
    if (!l.published) return { id, published: false, reason: "not_enough_holders" };
    return {
      id, published: true, holders: holders.size, carryInUsd: l.carryInUsd, movement: l.movement,
      buckets: l.buckets.map((b) => ({ atMs: b.atMs, totalUsd: b.totalUsd, realisedUsd: b.realisedUsd, unrealisedUsd: b.unrealisedUsd })),
    };
  }
  for (const h of holders) if (!shown.has(h)) return { id, published: false, reason: "small_cohort_not_agreed" };
  const win = { ...winIn, bucketMs: Math.max(winIn.bucketMs, SMALL_COHORT_BUCKET_MS) };
  const line = foldTotalLine(id, upToEnd.map((r) => r.fill), win, marks, closeFeeRate);
  // Grid times only, never a fill's own timestamp.
  const step = win.bucketMs;
  const grid = new Set<number>([win.startMs, win.endMs]);
  for (let t = Math.ceil(win.startMs / step) * step; t < win.endMs; t += step) grid.add(t);
  const pts = line.totals.filter((p) => grid.has(p.atMs));
  const [start, ...rest] = pts;
  if (!start) return { id, published: false, reason: "no_trades" };
  return {
    id, published: true, holders: "<3", carryInUsd: start.cumUsd, movement: true,
    buckets: rest.map((p) => ({ atMs: p.atMs, totalUsd: p.cumUsd, realisedUsd: p.realisedUsd, unrealisedUsd: p.unrealisedUsd })),
  };
}

/** Distinct holders per venue in a set of rows: venue splits need 3 or more. */
export function holdersByVenue(rows: readonly ScopedFill[]): Map<string, number> {
  const m = new Map<string, Set<string>>();
  for (const r of rows) {
    const v = r.fill.venue;
    if (!m.has(v)) m.set(v, new Set());
    m.get(v)!.add(r.holder);
  }
  return new Map([...m].map(([v, s]) => [v, s.size]));
}
