import { describe, expect, it } from "vitest";
import { foldTotalLine, windowFor } from "@/domain/performance";
import { reportPerformance } from "@/domain/report-performance";
import type { FillPayload } from "@/domain/fills";

const now = Date.parse("2026-11-29T08:00:00Z");
const day = 86_400_000;
function roundTrip(daysAgo: number, profit: number, mode: "live" | "paper" = "live"): FillPayload[] {
  const common = { mode, venue: "kraken", symbol: "BTCUSD", size: 1, feeUsd: 0, orderId: `order-${daysAgo}-${mode}` };
  return [
    { ...common, side: "buy", price: 100, notionalUsd: 100, tradeId: `buy-${daysAgo}`, filledAt: new Date(now - daysAgo * day - 60_000).toISOString() },
    { ...common, side: "sell", price: 100 + profit, notionalUsd: 100 + profit, realisedUsd: profit, tradeId: `sell-${daysAgo}`, filledAt: new Date(now - daysAgo * day).toISOString() },
  ];
}
const history = [...roundTrip(40, 100), ...roundTrip(20, 20), ...roundTrip(3, 3), ...roundTrip(0.5, 1)];

describe("personal report P&L", () => {
  it.each([
    ["24h", 1], ["7d", 4], ["30d", 24], ["all", 124],
  ] as const)("synchronizes %s chart and amount to the selected period, not lifetime carry-in", (range, expected) => {
    const win = windowFor(range, now, now - 41 * day);
    const line = foldTotalLine("mine_live", history, win, new Map(), 0);
    const result = reportPerformance([line], "live", range);
    expect(result?.netUsd).toBe(expected);
    expect(result?.points.at(-1)?.cumUsd).toBe(expected);
  });

  it("selects only live results when paper results also exist", () => {
    const win = windowFor("all", now, now - day);
    const live = foldTotalLine("mine_live", roundTrip(0.5, 1), win, new Map(), 0);
    const paper = foldTotalLine("mine_paper", roundTrip(0.5, 900, "paper"), win, new Map(), 0);
    expect(reportPerformance([paper, live], "live", "all")?.netUsd).toBe(1);
    expect(reportPerformance([paper, live], "paper", "all")?.netUsd).toBe(900);
  });

  it("shows zero and a flat baseline only for successfully read empty live history", () => {
    const line = foldTotalLine("mine_live", [], windowFor("24h", now, null), new Map(), 0);
    const result = reportPerformance([line], "live", "24h");
    expect(result?.netUsd).toBe(0);
    expect(result?.totalFills).toBe(0);
    expect(result?.points.every((point) => point.cumUsd === 0)).toBe(true);
    expect(reportPerformance([], "live", "24h")).toBeNull();
  });

  it("does not convert an unpriced open live position into a zero result", () => {
    const buy = roundTrip(0.5, 1)[0];
    if (!buy) throw new Error("Missing test buy");
    const line = foldTotalLine("mine_live", [buy], windowFor("24h", now, null), new Map(), 0);
    expect(reportPerformance([line], "live", "24h")?.netUsd).toBeNull();
    expect(reportPerformance([line], "live", "24h")?.incomplete).toBe(true);
  });

  it("includes marked open P&L change without double-counting pre-window gains", () => {
    const buy = roundTrip(3, 1)[0];
    if (!buy) throw new Error("Missing test buy");
    const win = windowFor("24h", now, null);
    const marks = new Map([["kraken:BTCUSD", { source: "Kraken", points: [{ atMs: win.startMs, price: 110 }, { atMs: now, price: 115 }] }]]);
    const line = foldTotalLine("mine_live", [buy], win, marks, 0);
    const result = reportPerformance([line], "live", "24h");
    expect(result?.netUsd).toBe(5);
    expect(result?.openChangeUsd).toBe(5);
    expect(result?.realisedUsd).toBe(0);
  });
});