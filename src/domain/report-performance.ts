import type { RangeKey, TotalLine } from "@/domain/performance";

export const REPORT_RANGES = ["24h", "7d", "30d", "all"] as const satisfies readonly RangeKey[];
export type ReportRange = (typeof REPORT_RANGES)[number];
export const REPORT_RANGE_LABELS: Record<ReportRange, string> = {
  "24h": "Daily", "7d": "Weekly", "30d": "30 Day", all: "All Time",
};

/** Use the shared FIFO/mark fold; range P&L is the change, not lifetime carry-in. */
export function reportPerformance(lines: readonly TotalLine[], mode: "paper" | "live", range: ReportRange) {
  const line = lines.find((item) => item.id === (mode === "live" ? "mine_live" : "mine_paper"));
  if (!line) return null;
  const first = line.totals[0];
  if (!first) return null;
  const baseline = range === "all" ? 0 : first.cumUsd;
  const incomplete = line.current.unpriced > 0 || (range !== "all" && first.unpriced > 0);
  return {
    netUsd: incomplete ? null : line.current.cumUsd - baseline,
    realisedUsd: line.current.realisedUsd - (range === "all" ? 0 : first.realisedUsd),
    openChangeUsd: incomplete ? null : line.current.unrealisedUsd - (range === "all" ? 0 : first.unrealisedUsd),
    points: line.totals.map((point) => ({
      atMs: point.atMs,
      cumUsd: point.unpriced > 0 || (range !== "all" && first.unpriced > 0) ? null : point.cumUsd - baseline,
    })),
    totalFills: line.totalFills,
    fills: line.fills,
    incomplete,
    stale: line.current.stale || (range !== "all" && first.stale),
    endMs: line.current.atMs,
  };
}