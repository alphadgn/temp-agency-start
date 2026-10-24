import { describe, expect, it } from "vitest";

import {
  bollingerSqueeze,
  bollingerZ,
  cvdDivergence,
  cvdSinceUtcDay,
  flowImbalanceF,
  fundingZ,
  largePrintShare,
  liquidationProxy,
  macdHistPct,
  maxPain,
  oiQuadrant,
  putCallRatio,
  reading,
  realisedVolPercentile,
  rvol,
  vwapDistanceAtr,
  washPumpFlag,
} from "../market-signals";
import type { FlowBar } from "../order-flow";
import { SIGNALS, signalChecks } from "../signals";

const M = 60_000;
const bar = (i: number, buy: number, sell: number, px = 100, large?: number): FlowBar => ({ t: Date.UTC(2026, 9, 24) + i * M, o: px, h: px + 1, l: px - 1, c: px, buyNotional: buy, sellNotional: sell, ...(large === undefined ? {} : { largeNotional: large }) });

describe("order-flow signals", () => {
  it("flow imbalance F = (buy - sell) / (buy + sell)", () => {
    expect(flowImbalanceF([bar(0, 300, 100), bar(1, 100, 100)])).toBeCloseTo(200 / 600, 9);
    expect(flowImbalanceF([{ t: 0, o: 1, h: 1, l: 1, c: 1 }])).toBeNull();
  });
  it("CVD sums buy minus sell from 00:00 UTC only", () => {
    const yesterday = { ...bar(0, 1000, 0), t: Date.UTC(2026, 9, 23, 23, 59) };
    expect(cvdSinceUtcDay([yesterday, bar(0, 50, 20), bar(1, 10, 30)])).toBe(10);
  });
  it("CVD divergence: price higher high with CVD lower high is bearish (-1)", () => {
    const first = Array.from({ length: 30 }, (_, i) => bar(i, 100, 10, 100 + i * 0.1));
    const second = Array.from({ length: 30 }, (_, i) => bar(30 + i, 10, 100, 105 + i * 0.1));
    expect(cvdDivergence([...first, ...second])).toBe(-1);
    expect(cvdDivergence(first.slice(0, 10))).toBeNull();
  });
  it("large-print share is the large notional over total, unavailable without the field", () => {
    expect(largePrintShare([bar(0, 50, 50, 100, 30), bar(1, 50, 50, 100, 10)])).toBeCloseTo(0.2, 9);
    expect(largePrintShare([bar(0, 50, 50)])).toBeNull();
  });
});

const H = 3_600_000;
const candles = (n: number, f: (i: number) => { c: number; v?: number }) =>
  Array.from({ length: n }, (_, i) => {
    const { c, v } = f(i);
    return { t: Date.UTC(2026, 0, 1) + i * H, o: c, h: c * 1.005, l: c * 0.995, c, v: v ?? 10 };
  });

describe("candle signals", () => {
  it("RVOL is the last volume over the prior 50-hour average", () => {
    expect(rvol(candles(51, (i) => ({ c: 100, v: i === 50 ? 30 : 10 })))).toBe(3);
    expect(rvol(candles(20, () => ({ c: 100 })))).toBeNull();
  });
  it("VWAP distance is (close - VWAP) / ATR", () => {
    expect(vwapDistanceAtr(candles(40, (i) => ({ c: i < 39 ? 100 : 101 })))!).toBeGreaterThan(0);
  });
  it("Bollinger z and squeeze", () => {
    const flat = Array.from({ length: 19 }, () => 100);
    expect(bollingerZ([...flat, 110])!).toBeGreaterThan(3);
    const wide = Array.from({ length: 160 }, (_, i) => 100 + (i % 2 === 0 ? 1 : -1) * (1 + i / 20));
    const tight = [...wide.slice(0, 120), ...Array.from({ length: 20 }, (_, i) => 100 + (i % 2 === 0 ? 0.1 : -0.1))];
    expect(bollingerSqueeze(tight)).toBe(1);
    expect(bollingerSqueeze(wide)).toBe(0);
  });
  it("MACD histogram turns positive after a turn up", () => {
    const down = Array.from({ length: 60 }, (_, i) => 200 - i);
    expect(macdHistPct([...down, ...Array.from({ length: 10 }, (_, i) => 140 + i * 3)])!).toBeGreaterThan(0);
  });
  it("realised-vol percentile is high after a calm period turns wild", () => {
    const n = 24 + 90 * 24;
    const closes = Array.from({ length: n }, (_, i) => 100 * Math.exp((i % 2 === 0 ? 1 : -1) * (i > n - 24 ? 0.03 : 0.002)));
    expect(realisedVolPercentile(closes)!).toBeGreaterThan(95);
    expect(realisedVolPercentile(closes.slice(0, 100))).toBeNull();
  });
});

describe("derivatives and options signals", () => {
  it("funding z-score of the latest rate", () => {
    const rates = [...Array.from({ length: 100 }, (_, i) => (i % 2 === 0 ? 1 : -1) * 1e-5), 1e-4];
    expect(fundingZ(rates)!).toBeGreaterThan(5);
    expect(fundingZ([1, 2])).toBeNull();
  });
  it("OI/price quadrant", () => {
    expect(oiQuadrant(1, 1)).toBe(1);
    expect(oiQuadrant(1, -1)).toBe(2);
    expect(oiQuadrant(-1, 1)).toBe(3);
    expect(oiQuadrant(-1, -1)).toBe(4);
    expect(oiQuadrant(0, 1)).toBeNull();
  });
  it("liquidation proxy needs both the OI drop and the large move", () => {
    expect(liquidationProxy(100, 90, 40, 10)).toBe(1);
    expect(liquidationProxy(100, 98, 40, 10)).toBe(0);
    expect(liquidationProxy(100, 90, 20, 10)).toBe(0);
  });
  it("max pain and put/call", () => {
    const opts = [
      { strike: 90, type: "put" as const, oi: 10 },
      { strike: 100, type: "put" as const, oi: 100 },
      { strike: 100, type: "call" as const, oi: 100 },
      { strike: 110, type: "call" as const, oi: 10 },
    ];
    expect(maxPain(opts)).toBe(100);
    expect(putCallRatio(opts)).toBeCloseTo(1, 9);
  });
});

describe("integrity guards and the filter contract", () => {
  it("wash/pump guard flags heavy volume with no move, or a huge move into thin depth", () => {
    expect(washPumpFlag({ rvol: 12, movePrice: 0.1, atr: 1, depthUsd: 1e6, thinDepthUsd: 5e4 })).toBe(1);
    expect(washPumpFlag({ rvol: 1, movePrice: 6, atr: 1, depthUsd: 1e4, thinDepthUsd: 5e4 })).toBe(1);
    expect(washPumpFlag({ rvol: 1, movePrice: 6, atr: 1, depthUsd: 1e6, thinDepthUsd: 5e4 })).toBe(0);
    expect(washPumpFlag({ rvol: 1, movePrice: 6, atr: 1, depthUsd: null, thinDepthUsd: 5e4 })).toBeNull();
  });
  it("a missing value is unavailable, never zero", () => {
    expect(reading(null, 5, "x").at).toBeNull();
    expect(reading(Number.NaN, 5, "x").value).toBeNull();
  });
  it("every signal is off unless switched on, and guards only block", () => {
    expect(signalChecks({}, {})).toEqual([]);
    expect(SIGNALS.filter((s) => s.kind === "blocker").map((b) => b.id).sort()).toEqual(["liquidation_cascade", "oi_long_liquidation", "spoof_guard", "wash_pump_guard"]);
    const on = { wash_pump_guard: { op: "gte" as const, value: 1 } };
    expect(signalChecks(on, { wash_pump_guard: { value: 0, at: 1, source: "s" } })[0]!.pass).toBe(true);
    expect(signalChecks(on, { wash_pump_guard: { value: 1, at: 1, source: "s" } })[0]!.pass).toBe(false);
    expect(signalChecks({ spoof_guard: { op: "gte", value: 1 } }, { spoof_guard: { value: null, at: null, source: "s" } })[0]!.pass).toBe(false);
  });
  it("a filter threshold decides the check", () => {
    const f = { rvol: { op: "gte" as const, value: 2 } };
    expect(signalChecks(f, { rvol: { value: 2.5, at: 1, source: "s" } })[0]!.pass).toBe(true);
    expect(signalChecks(f, { rvol: { value: 1.5, at: 1, source: "s" } })[0]!.pass).toBe(false);
  });
});
