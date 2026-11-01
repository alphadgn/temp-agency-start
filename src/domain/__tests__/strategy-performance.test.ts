import { describe, expect, it } from "vitest";

import { attributeFills, strategyColour, UNATTRIBUTED } from "@/domain/strategy-performance";
import { foldTotalLine } from "@/domain/performance";
import type { FillPayload } from "@/domain/fills";

const f = (o: Partial<FillPayload>): FillPayload => ({ mode: "live", venue: "kraken", symbol: "ETHUSDC", side: "buy", size: 1, price: 1, notionalUsd: 1, feeUsd: 0, orderId: "o", tradeId: Math.random().toString(), filledAt: "2026-10-21T18:05:09Z", ...o });

// The founder's three Kraken round trips: buys by order id, stop sells matched to their positions.
const fills = [
  f({ symbol: "ETHUSDC", size: 0.00238515, price: 2515.51, orderId: "B1", filledAt: "2026-10-21T18:05:09Z" }),
  f({ symbol: "SOLUSDC", size: 0.05520287, price: 108.69, orderId: "B2", filledAt: "2026-10-21T18:06:28Z" }),
  f({ symbol: "XBTUSDC", size: 0.00007082, price: 84715.74, orderId: "B3", filledAt: "2026-10-21T18:28:14Z" }),
  f({ symbol: "ETHUSDC", side: "sell", size: 0.00238515, price: 2389.62, orderId: "S1", filledAt: "2026-10-22T15:12:23Z", realisedUsd: -0.393863 }),
  f({ symbol: "SOLUSDC", side: "sell", size: 0.05520287, price: 103.22, orderId: "S2", filledAt: "2026-10-22T16:50:12Z", realisedUsd: -0.371544 }),
  f({ symbol: "XBTUSDC", side: "sell", size: 0.00007082, price: 80476.28, orderId: "S3", filledAt: "2026-10-23T23:10:57Z", realisedUsd: -0.36983 }),
];
const byOrder = new Map([["B1", "re"], ["B2", "re"], ["B3", "re"]]);
const positions = [
  { strategyId: "re", pair: "ETH/USDC", mode: "live", openedAtMs: Date.parse("2026-10-21T18:06:03Z"), closedAtMs: Date.parse("2026-10-22T15:12:23Z") },
  { strategyId: "re", pair: "SOL/USDC", mode: "live", openedAtMs: Date.parse("2026-10-21T18:07:03Z"), closedAtMs: Date.parse("2026-10-22T16:50:12Z") },
  { strategyId: "re", pair: "XBT/USDC", mode: "live", openedAtMs: Date.parse("2026-10-21T18:29:03Z"), closedAtMs: Date.parse("2026-10-23T23:10:57Z") },
];

describe("owner chart: one line per strategy", () => {
  it("puts all six founder fills on the Re-entry line and totals -$1.14 realised", () => {
    const g = attributeFills(fills, byOrder, positions);
    expect([...g.keys()]).toEqual(["re"]);
    expect(g.get("re")).toHaveLength(6);
    const win = { startMs: Date.parse("2026-10-20T00:00:00Z"), endMs: Date.parse("2026-10-25T00:00:00Z"), bucketMs: 3_600_000 };
    const line = foldTotalLine("mine_live", g.get("re")!, win, new Map() as never, 0.004);
    expect(line.current.realisedUsd).toBeCloseTo(-1.14, 2);
  });
  it("a fill no strategy matches stays on its own line", () => {
    const g = attributeFills([f({ symbol: "SOLUSDC", orderId: "X", filledAt: "2026-09-01T00:00:00Z" })], byOrder, positions);
    expect([...g.keys()]).toEqual([UNATTRIBUTED]);
  });
  it("native colours: venue colour for house Re-entry, neutral for User data, own colour per kind, stable spare for new kinds", () => {
    expect(strategyColour({ kind: "reentry", source: "house", venue: "kraken" })).toBe("var(--venue-kraken)");
    expect(strategyColour({ kind: "reentry", source: "house", venue: "robinhood" })).toBe("var(--venue-robinhood)");
    expect(strategyColour({ kind: "reentry", source: "csv", venue: "kraken" })).toBe("var(--venue-user)");
    expect(strategyColour({ kind: "pullback", source: "house", venue: "kraken" })).toBe("var(--venue-kraken)");
    expect(strategyColour({ kind: "perps", source: "house", venue: null })).toBe("var(--venue-kalshi)");
    const a = strategyColour({ kind: "future_kind", source: null, venue: null });
    expect(a).toBe(strategyColour({ kind: "future_kind", source: null, venue: null }));
    expect(a).toMatch(/strat-spare/);
  });
});
