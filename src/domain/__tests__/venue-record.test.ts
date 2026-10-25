import { describe, expect, it } from "vitest";

import type { FillPayload } from "@/domain/fills";
import { agentTotal, reconcileFills, venueFillTotals, type SectionFigures } from "@/domain/venue-record";

const fill = (over: Partial<FillPayload>): FillPayload => ({
  mode: "live", venue: "kraken", symbol: "XBT/USDC", side: "buy", size: 0.00007082, price: 84715.74, notionalUsd: 6, feeUsd: 0.024,
  orderId: "O1", tradeId: "T1", filledAt: "2026-10-22T10:00:00.000Z", ...over,
});

// The founder's three late-recorded stops from 2026-10-22/23 (realised -0.39, -0.37, -0.37).
const record: FillPayload[] = [
  fill({ tradeId: "T1", orderId: "B1" }),
  fill({ tradeId: "T2", orderId: "S1", side: "sell", realisedUsd: -0.39, feeUsd: 0.02 }),
  fill({ tradeId: "T3", orderId: "S2", side: "sell", realisedUsd: -0.37, feeUsd: 0.02 }),
  fill({ tradeId: "T4", orderId: "S3", side: "sell", realisedUsd: -0.37, feeUsd: 0.02 }),
  fill({ tradeId: "P1", mode: "paper", side: "sell", realisedUsd: 1.5, feeUsd: 0.01 }),
  fill({ tradeId: "R1", venue: "robinhood", mode: "paper", side: "sell", realisedUsd: 0.25, feeUsd: 0 }),
];

describe("Employment Record by venue", () => {
  it("adds realised P&L and fees per venue, live and paper apart", () => {
    const t = venueFillTotals(record, "kraken");
    expect(t.live.realisedUsd).toBeCloseTo(-1.13, 10);
    expect(t.live.feesUsd).toBeCloseTo(0.084, 10);
    expect(t.live.closingFills).toBe(3);
    expect(t.paper.realisedUsd).toBeCloseTo(1.5, 10);
    expect(venueFillTotals(record, "robinhood").paper.realisedUsd).toBeCloseTo(0.25, 10);
    expect(venueFillTotals(record, "robinhood").live.fills).toBe(0);
  });

  it("checks each live fill against the venue's own history", () => {
    const venueTrades = [
      { tradeId: "T1", orderId: "B1", pair: "XBTUSDC", side: "buy" as const, price: 84715.74, volume: 0.00007082, cost: 6, fee: 0.024, timeMs: Date.parse("2026-10-22T10:00:00Z") },
      { tradeId: "T9", orderId: "S9", pair: "XBTUSDC", side: "sell" as const, price: 80000, volume: 0.0001, cost: 8, fee: 0.03, timeMs: Date.parse("2026-10-23T10:00:00Z") },
      { tradeId: "X1", orderId: "MANUAL", pair: "ETHUSDC", side: "buy" as const, price: 2500, volume: 0.01, cost: 25, fee: 0.1, timeMs: Date.parse("2026-10-23T11:00:00Z") },
    ];
    const r = reconcileFills({ fills: record, venue: "kraken", venueTrades, sinceMs: Date.parse("2026-10-01T00:00:00Z"), appOrderIds: new Set(["S9"]) });
    expect(r.rows.find((x) => x.fill.tradeId === "T1")?.status).toBe("matched");
    expect(r.rows.find((x) => x.fill.tradeId === "T2")?.status).toBe("not_in_venue_history");
    expect(r.rows.find((x) => x.fill.tradeId === "P1")?.status).toBe("paper");
    expect(r.missingFromRecord.map((t) => t.tradeId)).toEqual(["T9"]);
    expect(r.otherTrades).toBe(1);
  });

  it("never claims a match when the venue could not be read", () => {
    const r = reconcileFills({ fills: record, venue: "kraken", venueTrades: null, sinceMs: 0, appOrderIds: new Set() });
    expect(r.rows.filter((x) => x.fill.mode === "live").every((x) => x.status === "venue_not_read")).toBe(true);
  });

  it("the TEMP Agent total is the sum of venues, live and paper apart, and names venues not read", () => {
    const s: SectionFigures[] = [
      { venue: "kraken", balanceUsd: 27.94, balanceComplete: true, live: { realisedUsd: -1.14, feesUsd: 0.08, unrealisedUsd: 0 }, paper: { realisedUsd: 1.5, feesUsd: 0.01, unrealisedUsd: 0.2 } },
      { venue: "robinhood", balanceUsd: null, balanceComplete: false, live: { realisedUsd: 0, feesUsd: 0, unrealisedUsd: 0 }, paper: { realisedUsd: 0.25, feesUsd: 0, unrealisedUsd: null } },
      { venue: "kalshi", balanceUsd: 10, balanceComplete: true, live: { realisedUsd: 0, feesUsd: 0, unrealisedUsd: 0 }, paper: { realisedUsd: 0, feesUsd: 0, unrealisedUsd: 0 } },
    ];
    const t = agentTotal(s);
    expect(t.balanceUsd).toBeCloseTo(37.94, 10);
    expect(t.balancesMissing).toEqual(["robinhood"]);
    expect(t.live.realisedUsd).toBeCloseTo(-1.14, 10);
    expect(t.paper.realisedUsd).toBeCloseTo(1.75, 10);
    expect(t.paper.unrealisedUsd).toBeNull(); // one venue has no price: never guessed
  });
});
