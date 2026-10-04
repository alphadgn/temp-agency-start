import { describe, expect, it } from "vitest";
import { applyFill, dedupeFills, sumPartials, type LotBook } from "../fills";

const f = (tradeId: string, filledAt: string) => ({ venue: "kraken", tradeId, filledAt });

describe("fills", () => {
  it("ignores a duplicate trade id", () => {
    const out = dedupeFills([f("T1", "2026-10-01T00:00:00Z"), f("T2", "2026-10-01T00:01:00Z"), f("T1", "2026-10-01T00:00:00Z")]);
    expect(out.map((x) => x.tradeId)).toEqual(["T1", "T2"]);
  });

  it("sums partial fills", () => {
    const s = sumPartials([
      { size: 0.4, notionalUsd: 400, feeUsd: 1.04 },
      { size: 0.6, notionalUsd: 606, feeUsd: 1.5756 },
    ]);
    expect(s.size).toBeCloseTo(1);
    expect(s.notionalUsd).toBeCloseTo(1006);
    expect(s.feeUsd).toBeCloseTo(2.6156);
    expect(s.avgPrice).toBeCloseTo(1006);
  });

  it("computes realised P&L after fees, FIFO", () => {
    const book: LotBook = new Map();
    const base = { venue: "kraken", symbol: "XBTUSD" };
    expect(applyFill(book, { ...base, side: "buy", size: 1, notionalUsd: 100, feeUsd: 1 })).toBeNull();
    expect(applyFill(book, { ...base, side: "buy", size: 1, notionalUsd: 120, feeUsd: 1 })).toBeNull();
    // Sell 1.5 at 130 each = 195, fee 2. Net unit 128.6667.
    // FIFO: 1 @ 101 + 0.5 @ 121 = 161.5 cost. Realised = 193 - 161.5 = 31.5.
    const r = applyFill(book, { ...base, side: "sell", size: 1.5, notionalUsd: 195, feeUsd: 2 });
    expect(r).toBeCloseTo(31.5);
    expect(book.get("kraken:XBTUSD")![0]!.size).toBeCloseTo(0.5);
  });
});
