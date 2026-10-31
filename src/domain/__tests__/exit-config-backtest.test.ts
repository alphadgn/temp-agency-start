import { describe, expect, it } from "vitest";

import { equityDaily, reentryCandidates, runConfig, walkPosition, type ExitConfig, type PairBars } from "../exit-config-backtest";

const MIN = 60_000;
function bars(rows: [number, number, number, number][], orderMin = 0.00006): PairBars {
  return {
    pair: "XBT/USDC",
    t: Float64Array.from(rows.map((_, i) => i * MIN)),
    o: Float64Array.from(rows.map((r) => r[0])),
    h: Float64Array.from(rows.map((r) => r[1])),
    l: Float64Array.from(rows.map((r) => r[2])),
    c: Float64Array.from(rows.map((r) => r[3])),
    orderMin,
    costMin: 0.5,
    barMs: MIN,
  };
}
const proposed: ExitConfig = { stakeUsd: 6, takeProfitPct: 7.5, stopLossPct: 2, trailingStopPct: 2, tpFill: "taker", takerFee: 0.008, makerFee: 0.004, slippageBps: 25 };
const noSlip = { ...proposed, slippageBps: 0 };

describe("exit-config backtest rules", () => {
  it("counts a bar that touches both the stop and the target as the stop", () => {
    const b = bars([[100, 100, 100, 100], [100, 110, 97, 105]]);
    const t = walkPosition(b, 0, noSlip)!;
    expect(t.reason).toBe("fixed_stop");
    expect(t.exit).toBeCloseTo(98, 6);
  });

  it("moves the trailing stop only from highs of completed bars", () => {
    // Bar 1 rises to 105 and dips to 98.5 in the same bar: the stop is still the fixed 98.
    const b = bars([[100, 100, 100, 100], [100, 105, 98.5, 104], [104, 104, 102.8, 103]]);
    const t = walkPosition(b, 0, noSlip)!;
    // After bar 1 completes the trail is 105 * 0.98 = 102.9; bar 2 touches 102.8.
    expect(t.reason).toBe("trailing_stop");
    expect(t.exit).toBeCloseTo(102.9, 6);
    expect(t.closedAt).toBe(3 * MIN);
  });

  it("charges 0.80% taker on entry and stop exits, plus 25 bps slippage on each taker fill", () => {
    const b = bars([[100, 100, 100, 100], [99, 99, 90, 92]]);
    const t = walkPosition(b, 0, proposed)!;
    const entry = 100 * 1.0025;
    const exit = entry * 0.98 * 0.9975;
    const qty = 6 / entry;
    expect(t.pnlUsd).toBeCloseTo(qty * exit - 6 - 0.008 * 6 - 0.008 * qty * exit, 9);
  });

  it("fills a maker take-profit at the target with 0.40% and no slippage", () => {
    const b = bars([[100, 100, 100, 100], [100, 108, 100, 107]]);
    const t = walkPosition(b, 0, { ...proposed, tpFill: "maker" })!;
    const entry = 100 * 1.0025;
    const qty = 6 / entry;
    const exit = entry * 1.075;
    expect(t.reason).toBe("take_profit");
    expect(t.pnlUsd).toBeCloseTo(qty * exit - 6 - 0.048 - 0.004 * qty * exit, 9);
  });

  it("skips a trade when the stake is below the venue minimum at that price", () => {
    // 0.00006 BTC at 100,000 is $6, and the live minimum adds the fee and a 10% buffer.
    const b = bars([[100_000, 100_000, 100_000, 100_000], [100_000, 100_000, 90_000, 90_000]]);
    const r = runConfig({ bars: new Map([["XBT/USDC", b]]), candidates: [{ pair: "XBT/USDC", t: 0 }], cfg: proposed });
    expect(r.trades).toHaveLength(0);
    expect(r.skippedMinimum).toBe(1);
  });

  it("holds one open position per pair and applies the daily cap", () => {
    const b = bars([[100, 100, 100, 100], [100, 100, 100, 100], [100, 100, 90, 90], [90, 90, 90, 90], [90, 90, 90, 90]]);
    const m = new Map([["XBT/USDC", b]]);
    const cands = [0, MIN, 3 * MIN, 4 * MIN].map((t) => ({ pair: "XBT/USDC", t }));
    const r = runConfig({ bars: m, candidates: cands, cfg: noSlip, dailyCapUsd: 12 });
    expect(r.skippedBusy).toBe(2);
    expect(r.trades).toHaveLength(1);
    expect(r.skippedDailyCap).toBe(0);
    expect(r.openAtEnd).toBe(1);
    const capped = runConfig({ bars: m, candidates: cands, cfg: noSlip, dailyCapUsd: 6 });
    expect(capped.skippedDailyCap).toBe(2);
    expect(capped.trades).toHaveLength(1);
  });

  it("writes one cumulative point per day, per week past 2,000 days", () => {
    const day = 86_400_000;
    const pts = equityDaily([{ pair: "X", openedAt: 0, closedAt: day + 5, entry: 1, exit: 1, pnlUsd: 1.234, netPct: 0, reason: "take_profit" }], 0, 3 * day);
    expect(pts).toEqual([{ d: "1970-01-01", pnl: 0 }, { d: "1970-01-02", pnl: 1.23 }, { d: "1970-01-03", pnl: 1.23 }, { d: "1970-01-04", pnl: 1.23 }]);
    expect(equityDaily([], 0, 2100 * day).length).toBe(301);
  });

  it("takes a Re-entry dip or breakout of at least the floor, as the live 'both' rule does", () => {
    const flat = Array.from({ length: 20 }, (_, i) => ({ t: i * 3_600_000, o: 100, h: 100, l: 100, c: 100, v: 1 }));
    const dip = [...flat, { t: 20 * 3_600_000, o: 100, h: 100, l: 96, c: 96, v: 1 }];
    const rule = { floorPoints: 2.5, meanBars: 20, rsiPeriod: 14, rsiBuyBelow: null, spotEntry: "both" as const, logic: "or" as const };
    expect(reentryCandidates("X", dip, rule).map((c) => c.t)).toEqual([21 * 3_600_000]);
    const up = [...flat, { t: 20 * 3_600_000, o: 100, h: 104, l: 100, c: 104, v: 1 }];
    expect(reentryCandidates("X", up, rule)).toHaveLength(1);
    expect(reentryCandidates("X", up, { ...rule, spotEntry: "dip" })).toHaveLength(0);
  });
});
