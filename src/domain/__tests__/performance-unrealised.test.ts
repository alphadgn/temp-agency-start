import { describe, expect, it } from "vitest";

import { foldTotalLine } from "@/domain/performance";
import type { FillPayload } from "@/domain/fills";

const buy: FillPayload = {
  mode: "live",
  venue: "kraken",
  symbol: "XXBTZUSD",
  side: "buy",
  size: 1,
  price: 100,
  notionalUsd: 100,
  feeUsd: 1,
  orderId: "o",
  tradeId: "t1",
  filledAt: new Date(1_000_000).toISOString(),
};

describe("total = realised + unrealised", () => {
  const win = { startMs: 0, endMs: 3_000_000, bucketMs: 0 };
  it("marks open lots at the venue price less the closing fee", () => {
    const marks = new Map([["kraken:XXBTZUSD", { source: "Kraken", points: [{ atMs: 2_000_000, price: 110 }] }]]);
    const l = foldTotalLine("kraken_live", [buy], win, marks, 0.01);
    // 110 * 0.99 - 101 = 7.9
    expect(l.current.unrealisedUsd).toBeCloseTo(7.9);
    expect(l.current.realisedUsd).toBe(0);
    expect(l.current.open).toBe(1);
    expect(l.current.markSource).toBe("Kraken");
  });
  it("no price means excluded and flagged, never guessed", () => {
    const l = foldTotalLine("kraken_live", [buy], win, new Map(), 0.01);
    expect(l.current.unrealisedUsd).toBe(0);
    expect(l.current.unpriced).toBe(1);
  });
});
