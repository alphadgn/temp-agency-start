import { describe, expect, it } from "vitest";

import { assess, runSlot, WATCHLIST } from "@/domain/market-conditions";
import { severityOf } from "@/domain/notifications";

const bars = (closes: number[]) =>
  closes.map((c) => ({ high: c * 1.01, low: c * 0.99, close: c, volume: 10 }));

describe("market conditions", () => {
  it("starts from BTC, ETH and SOL and now watches 20 Kraken USD pairs", () => {
    expect(WATCHLIST.slice(0, 3).map((w) => w.asset)).toEqual(["BTC", "ETH", "SOL"]);
    expect(WATCHLIST).toHaveLength(20);
    expect(new Set(WATCHLIST.map((w) => w.altname)).size).toBe(20);
  });
  it("one run per 4-hour slot", () => {
    expect(runSlot(Date.UTC(2026, 10, 7, 5, 59))).toBe("2026-11-06T14:30:00.000Z");
    expect(runSlot(Date.UTC(2026, 10, 7, 7, 50))).toBe("2026-11-07T08:00:00.000Z");
  });
  it("too little data is NO TRADE", () => {
    expect(assess(bars([1, 2, 3])).lean).toBe("no_trade");
  });
  it("a steady uptrend with an overbought RSI is NO TRADE, not long", () => {
    const up = Array.from({ length: 120 }, (_, i) => 100 + i);
    expect(assess(bars(up)).lean).toBe("no_trade");
  });
  it("an uptrend with a pullback leans long with an invalidation below price", () => {
    const up = Array.from({ length: 120 }, (_, i) => 100 + i + (i % 2 === 0 ? 3 : -3));
    const a = assess(bars(up));
    expect(a.lean).toBe("long");
    expect(a.invalidation!).toBeLessThan(a.price!);
  });
  it("market updates have their own severity, different from every other", () => {
    expect(severityOf({ kind: "market_conditions" })).toBe("market");
  });
});
