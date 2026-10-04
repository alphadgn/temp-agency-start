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
  | { readonly id: LineId; readonly published: true; readonly carryInUsd: number; readonly buckets: readonly PublicBucket[] }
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
  const cumTemps = new Set<number>();
  let i = 0;
  while (i < sorted.length && Date.parse(sorted[i]!.fill.filledAt) <= start.atMs) cumTemps.add(sorted[i++]!.tempId);

  const out: PublicBucket[] = [];
  let pendTemps = new Set<number>();
  let pendFills = 0;
  // Each emitted bucket keeps its own fills' TEMP set so a trailing small group can merge back.
  const bucketTemps: Set<number>[] = [];
  for (const p of rest) {
    while (i < sorted.length && Date.parse(sorted[i]!.fill.filledAt) <= p.atMs) {
      const r = sorted[i++]!;
      pendTemps.add(r.tempId);
      cumTemps.add(r.tempId);
      pendFills++;
    }
    if (pendFills > 0 && pendTemps.size < MIN_TEMPS) continue; // merge forward
    out.push({ atMs: p.atMs, totalUsd: p.cumUsd, realisedUsd: p.realisedUsd, unrealisedUsd: p.unrealisedUsd, temps: mask(cumTemps.size), fills: pendFills });
    bucketTemps.push(pendTemps);
    pendTemps = new Set();
    pendFills = 0;
  }
  if (pendFills > 0) {
    // Trailing small group: merge backward into earlier buckets until it is large enough.
    const last = rest[rest.length - 1]!;
    while (out.length > 0 && pendTemps.size < MIN_TEMPS) {
      const prev = out.pop()!;
      for (const t of bucketTemps.pop()!) pendTemps.add(t);
      pendFills += prev.fills;
    }
    if (pendTemps.size >= MIN_TEMPS || out.length === 0) {
      out.push({ atMs: last.atMs, totalUsd: last.cumUsd, realisedUsd: last.realisedUsd, unrealisedUsd: last.unrealisedUsd, temps: mask(cumTemps.size), fills: pendFills });
    }
  }
  const startTemps = new Set(sorted.filter((r) => Date.parse(r.fill.filledAt) <= start.atMs).map((r) => r.tempId));
  // A carry-in built from fewer than 3 TEMPs would expose them: start from the first published bucket's level instead.
  const carryInUsd = startTemps.size === 0 || startTemps.size >= MIN_TEMPS ? start.cumUsd : (out[0]?.totalUsd ?? 0);
  return { id, published: true, carryInUsd, buckets: out };
}
