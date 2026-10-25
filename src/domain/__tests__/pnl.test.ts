import { describe, expect, it } from "vitest";

import type { EmploymentEvent } from "../events";
import { curveSince, pnlBook, winRatePct } from "../pnl";

const DAY = Date.UTC(2026, 9, 2);

function fill(
  positionId: string,
  at: number,
  opts: { tempId?: number; cost: number; mark: number | null; settled: boolean; fee?: number },
): EmploymentEvent {
  return {
    id: `${positionId}-${at}`,
    at,
    tempId: opts.tempId ?? 25,
    type: "financial_result",
    positionId,
    market: `M-${positionId}`,
    outcome: null,
    shares: 10,
    costCents: opts.cost,
    markCents: opts.mark,
    settled: opts.settled,
    ...(opts.fee === undefined ? {} : { feeCents: opts.fee }),
  };
}

describe("pnlBook", () => {
  it("counts a position once, by its latest event, and nets fees", () => {
    const events = [
      fill("a", DAY - 5000, { cost: 50, mark: 55, settled: false }),
      fill("a", DAY + 1000, { cost: 50, mark: 70, settled: true, fee: 20 }),
      fill("b", DAY - 9000, { cost: 40, mark: 30, settled: true }),
    ];
    const book = pnlBook(events, [25], DAY);
    // a: 10 * (70-50)c = $2.00 less $0.20 fee; b: -$1.00
    expect(book.realisedUsd).toBeCloseTo(0.8);
    expect(book.todayUsd).toBeCloseTo(1.8);
    expect(book.wins).toBe(1);
    expect(book.losses).toBe(1);
    expect(winRatePct(book)).toBe(50);
    expect(book.curve.map((p) => Number(p.cumUsd.toFixed(2)))).toEqual([-1, 0.8]);
    expect(book.open).toHaveLength(0);
  });

  it("leaves unpriced positions out and says so", () => {
    const events = [
      fill("a", DAY, { cost: 50, mark: null, settled: false }),
      fill("b", DAY, { cost: 50, mark: 60, settled: false }),
    ];
    const book = pnlBook(events, [25], DAY);
    expect(book.unrealisedUsd).toBeNull();
    expect(book.unpriced).toBe(1);
    expect(book.costBasisUsd).toBeCloseTo(10);
  });

  it("keeps each TEMP's book apart", () => {
    const events = [
      fill("a", DAY, { tempId: 1, cost: 50, mark: 60, settled: true }),
      fill("a", DAY, { tempId: 2, cost: 50, mark: 40, settled: true }),
    ];
    expect(pnlBook(events, [1], DAY).realisedUsd).toBeCloseTo(1);
    expect(pnlBook(events, [2], DAY).realisedUsd).toBeCloseTo(-1);
    expect(pnlBook(events, [1, 2], DAY).realisedUsd).toBeCloseTo(0);
  });
});

describe("curveSince", () => {
  it("starts a window from the running total at its start", () => {
    const curve = [
      { atMs: 1, cumUsd: 5 },
      { atMs: 10, cumUsd: 7 },
    ];
    expect(curveSince(curve, 5)).toEqual([
      { atMs: 5, cumUsd: 5 },
      { atMs: 10, cumUsd: 7 },
    ]);
  });
});

import { foldFinancial as foldFinancialSpot } from "@/domain/financial";
describe("spot positions never become prediction contracts", () => {
  it("a later row that labels a spot position YES with no mark is ignored", () => {
    const base = { tempId: 25, type: "financial_result" as const, positionId: "p1", market: "Buy ETH/USDC spot on Kraken", shares: 0.00238515, settled: false };
    const events = [
      { ...base, id: "a", at: 1, outcome: null, costCents: 251551, markCents: 251591, mode: "live" },
      { ...base, id: "b", at: 2, outcome: "yes", costCents: 251551, markCents: null },
    ] as never;
    const f = foldFinancialSpot(25, events);
    expect(f.positions).toHaveLength(1);
    expect(f.positions[0]!.outcome).toBeNull();
    expect(f.positions[0]!.markCents).toBe(251591);
  });
});
