import { describe, expect, it } from "vitest";

import { conditionsFromTrades, matchConditions, nextStatus, recheckVerdict } from "../playbook";
import { kalshiTopOfBook } from "../kalshi-model";

const entries = Array.from({ length: 20 }, (_, i) => ({ at: Date.UTC(2026, 10, 2, 10 + (i % 2)), features: { rsi14: 30 + i, atr_pct: 2 + i * 0.1 } }));

describe("Playbook conditions", () => {
  const c = conditionsFromTrades({ asset: "BTC", venue: "kraken", timeframeMinutes: 60, signal: "reentry (60m)", entries });
  it("stores 10th to 90th percentile ranges of the indicators at entry", () => {
    expect(c.ranges["rsi14"]!.lo).toBeCloseTo(31.9, 6);
    expect(c.ranges["rsi14"]!.hi).toBeCloseTo(47.1, 6);
  });
  it("keeps the hours the trades concentrated in for intraday setups", () => {
    expect(c.hoursUtc).toEqual([10, 11]);
  });
  it("matches only when the signal fires and every range holds", () => {
    const at = Date.UTC(2026, 10, 9, 10);
    expect(matchConditions(c, { at, asset: "BTC", signalFired: true, features: { rsi14: 40, atr_pct: 3 } }).match).toBe(true);
    const off = matchConditions(c, { at, asset: "BTC", signalFired: true, features: { rsi14: 60, atr_pct: 3 } });
    expect(off.match).toBe(false);
    expect(off.why.join(" ")).toContain("rsi14 60.000 outside");
    expect(matchConditions(c, { at, asset: "BTC", signalFired: false, features: { rsi14: 40, atr_pct: 3 } }).match).toBe(false);
    expect(matchConditions(c, { at: Date.UTC(2026, 10, 9, 15), asset: "BTC", signalFired: true, features: { rsi14: 40, atr_pct: 3 } }).match).toBe(false);
  });
});

describe("daily re-check", () => {
  it("moves Active to Watch on one fail and Removed on the second in a row", () => {
    const w = nextStatus({ status: "active", consecutiveFails: 0 }, "fail");
    expect(w).toEqual({ status: "watch", consecutiveFails: 1, changed: true });
    expect(nextStatus({ status: "watch", consecutiveFails: 1 }, "fail").status).toBe("removed");
  });
  it("restores Active on a pass and never revives Removed", () => {
    expect(nextStatus({ status: "watch", consecutiveFails: 1 }, "pass")).toEqual({ status: "active", consecutiveFails: 0, changed: true });
    expect(nextStatus({ status: "removed", consecutiveFails: 2 }, "pass").status).toBe("removed");
  });
  it("fails on net <= 0, PF < 1.2 or a 90-day loss chance >= 40%", () => {
    expect(recheckVerdict({ trades: 20, netUsd: 0, profitFactor: 2, pLoss90: 0.1 }).verdict).toBe("fail");
    expect(recheckVerdict({ trades: 20, netUsd: 5, profitFactor: 1.1, pLoss90: 0.1 }).verdict).toBe("fail");
    expect(recheckVerdict({ trades: 20, netUsd: 5, profitFactor: 1.5, pLoss90: 0.4 }).verdict).toBe("fail");
    expect(recheckVerdict({ trades: 20, netUsd: 5, profitFactor: 1.5, pLoss90: 0.2 }).verdict).toBe("pass");
    expect(recheckVerdict({ trades: 3, netUsd: -5, profitFactor: 0.2, pLoss90: null }).verdict).toBe("insufficient");
  });
});

describe("Kalshi public book", () => {
  it("reads the YES ask from the best NO bid and its depth", () => {
    const t = kalshiTopOfBook({ yes: [[0.4, 10], [0.42, 5]], no: [[0.5, 7], [0.55, 20]] });
    expect(t.bid).toBe(0.42);
    expect(t.ask).toBe(0.45);
    expect(t.yesAskDepth).toBe(20);
    expect(t.noAskDepth).toBe(5);
  });
});
