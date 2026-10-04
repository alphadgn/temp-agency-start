/**
 * Collection performance: cumulative realised P&L per line, folded from
 * financial_result events. Pure. Returns aggregates only.
 */

export type LineId = "collection_paper" | "kraken_live" | "robinhood_live" | "mine_paper" | "mine_live";

export interface PerfPoint {
  readonly atMs: number;
  readonly cumUsd: number;
}

export interface PerfLine {
  readonly id: LineId;
  readonly points: readonly PerfPoint[];
  /** Closed trades counted. */
  readonly closes: number;
  /** Fills seen (open or closed). */
  readonly fills: number;
}

export interface FillRow {
  /** Opaque key: owner + temp + position. Never returned. */
  readonly key: string;
  readonly atMs: number;
  readonly mode: "paper" | "live";
  readonly venue: string;
  readonly shares: number;
  readonly costCents: number;
  readonly markCents: number | null;
  readonly settled: boolean;
  readonly feeCents: number;
}

export function rowFromPayload(key: string, atIso: string, p: Record<string, unknown>): FillRow | null {
  const shares = Number(p["shares"]);
  const cost = Number(p["costCents"]);
  if (!Number.isFinite(shares) || !Number.isFinite(cost)) return null;
  const mark = p["markCents"] == null ? null : Number(p["markCents"]);
  const market = String(p["market"] ?? "");
  const venue =
    typeof p["venue"] === "string"
      ? (p["venue"] as string)
      : market.includes("(Kraken)") || market.includes("(kraken)")
        ? "kraken"
        : "polymarket";
  return {
    key,
    atMs: Date.parse(atIso),
    mode: p["mode"] === "paper" ? "paper" : "live",
    venue,
    shares,
    costCents: cost,
    markCents: mark !== null && Number.isFinite(mark) ? mark : null,
    settled: p["settled"] === true,
    feeCents: Number(p["feeCents"] ?? 0) || 0,
  };
}

export function foldLine(id: LineId, rows: readonly FillRow[], pick: (r: FillRow) => boolean): PerfLine {
  const latest = new Map<string, FillRow>();
  for (const r of [...rows].filter(pick).sort((a, b) => a.atMs - b.atMs)) latest.set(r.key, r);
  const closed = [...latest.values()]
    .filter((r) => r.settled && r.markCents !== null)
    .sort((a, b) => a.atMs - b.atMs);
  const points: PerfPoint[] = [];
  let run = 0;
  for (const r of closed) {
    run += (r.shares * (r.markCents! - r.costCents) - r.feeCents) / 100;
    const last = points[points.length - 1];
    if (last && last.atMs === r.atMs) points[points.length - 1] = { atMs: r.atMs, cumUsd: run };
    else points.push({ atMs: r.atMs, cumUsd: run });
  }
  return { id, points, closes: closed.length, fills: latest.size };
}
