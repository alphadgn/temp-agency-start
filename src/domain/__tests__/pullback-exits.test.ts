import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { capSellQty, decideExit, initialStop, ratchetStop, type PositionState } from "../exits";
import { ema, isToppingTail, isWickRetest, sessionVwap, swings, type Candle } from "../indicators";
import { evaluatePullback, pullbackSize, PULLBACK_DEFAULTS, strategyKindOf } from "../pullback";

const c = (t: number, o: number, h: number, l: number, cl: number, v = 10): Candle => ({ t: t * 300_000, o, h, l, c: cl, v });
const params = { trim_pct: 33, topping_tail_wick_ratio: 2, exit_at_target: true, max_hold_hours: 24 };
const base: PositionState = { openedQty: 1, remainingQty: 1, entry: 100, stop: 95, target: 120, lastBreakoutHigh: 105, trimsDone: 0, openedAt: 0 };
const now = 60_000;

describe("indicators", () => {
  it("EMA of a constant series is the constant", () => expect(ema(Array(30).fill(5), 9)).toBeCloseTo(5));
  it("session VWAP weights by volume", () => {
    expect(sessionVwap([c(0, 10, 10, 10, 10, 1), c(1, 20, 20, 20, 20, 3)])).toBeCloseTo(17.5);
  });
  it("finds swing highs and lows", () => {
    const xs = [1, 2, 5, 2, 1, 2, 6, 2, 1].map((h, i) => c(i, h, h, h - 0.5, h));
    expect(swings(xs).highs.map((s) => s.price)).toEqual([5, 6]);
  });
  it("wick retest: low under the 9, close above", () => {
    expect(isWickRetest(c(0, 101, 102, 98, 101.5), 100)).toBe(true);
    expect(isWickRetest(c(0, 101, 102, 98, 99), 100)).toBe(false);
  });
  it("topping tail needs a long upper wick on above-average volume", () => {
    const tail = c(0, 100, 110, 99.5, 100.5, 50);
    expect(isToppingTail(tail, 10, 2)).toBe(true);
    expect(isToppingTail(tail, 100, 2)).toBe(false);
    expect(isToppingTail(c(0, 100, 101, 99, 100.9, 50), 10, 2)).toBe(false);
  });
});

describe("Pullback entry", () => {
  it("refuses with too few candles", () => {
    const r = evaluatePullback({ intraday: [c(0, 1, 1, 1, 1)], daily: [], params: PULLBACK_DEFAULTS, feeRate: 0.0026 });
    expect(r.pass).toBe(false);
  });
  it("risk-based size is the smaller of stake and risk", () => {
    expect(pullbackSize({ entry: 100, stop: 98, maxStakeUsd: 1000, riskUsd: 10 })).toBeCloseTo(5);
    expect(pullbackSize({ entry: 100, stop: 98, maxStakeUsd: 200, riskUsd: 10 })).toBeCloseTo(2);
    expect(pullbackSize({ entry: 100, stop: 101, maxStakeUsd: 200, riskUsd: 10 })).toBe(0);
  });
  it("kind dispatch defaults to reentry", () => {
    expect(strategyKindOf(undefined)).toBe("reentry");
    expect(strategyKindOf("pullback")).toBe("pullback");
  });
});

describe("exits", () => {
  it("initial stop is the wick low minus the buffer", () => expect(initialStop(100, 0.1)).toBeCloseTo(99.9));
  it("stop ratchets up and never down", () => {
    expect(ratchetStop(95, 97)).toBe(97);
    expect(ratchetStop(95, 90)).toBe(95);
  });
  it("breakout raises the stop to the breakout candle low and trims", () => {
    const a = decideExit({ position: base, candles: [c(1, 104, 107, 103, 106)], params, orderMin: 0.01, now });
    expect(a.kind).toBe("trim");
    if (a.kind === "trim") {
      expect(a.newStop).toBe(103);
      expect(a.qty).toBeCloseTo(0.33);
    }
  });
  it("a breakout candle whose low is under the stop never lowers it", () => {
    const a = decideExit({ position: { ...base, stop: 99 }, candles: [c(1, 104, 107, 99.5, 106)], params, orderMin: 0.01, now });
    expect(a.kind === "trim" || a.kind === "raise_stop").toBe(true);
    if (a.kind === "trim" || a.kind === "raise_stop") expect(a.newStop).toBeGreaterThanOrEqual(99);
  });
  it("skips a trim below the venue minimum but still raises the stop", () => {
    const a = decideExit({ position: { ...base, remainingQty: 0.001, openedQty: 0.001 }, candles: [c(1, 104, 107, 103, 106)], params, orderMin: 0.0005, now });
    expect(a.kind).toBe("raise_stop");
  });
  it("sells everything when the stop is touched", () => {
    const a = decideExit({ position: base, candles: [c(1, 98, 99, 94, 96)], params, orderMin: 0, now });
    expect(a).toMatchObject({ kind: "sell_all", reason: "stop", qty: 1 });
  });
  it("sells everything on a topping tail", () => {
    const hist = Array.from({ length: 10 }, (_, i) => c(i, 101, 102, 100, 101, 10));
    const a = decideExit({ position: { ...base, lastBreakoutHigh: 200 }, candles: [...hist, c(11, 101, 112, 100.5, 101.5, 40)], params, orderMin: 0, now });
    expect(a).toMatchObject({ kind: "sell_all", reason: "topping_tail" });
  });
  it("sells everything at the target when exit_at_target is on", () => {
    const a = decideExit({ position: base, candles: [c(1, 110, 121, 109, 115)], params, orderMin: 0, now });
    expect(a).toMatchObject({ kind: "sell_all", reason: "target" });
  });
  it("exits at market after the maximum hold when forced", () => {
    const a = decideExit({ position: base, candles: [c(1, 101, 102, 100, 101)], params: { ...params, force_exit_at_max_hold: true }, orderMin: 0, now: 25 * 3_600_000 });
    expect(a).toMatchObject({ kind: "sell_all", reason: "max_hold" });
  });
  it("no sell can exceed the app-opened remaining quantity", () => {
    expect(capSellQty(5, 1)).toBe(1);
    expect(capSellQty(1, 0)).toBe(0);
    const a = decideExit({ position: { ...base, remainingQty: 0.4 }, candles: [c(1, 98, 99, 94, 96)], params, orderMin: 0, now });
    if (a.kind === "sell_all") expect(a.qty).toBeLessThanOrEqual(0.4);
  });
  it("kill switch allows exits: the exits engine never reads the trading state", () => {
    const src = readFileSync(new URL("../../lib/positions.server.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/trading-state|isRunning|trading_state/);
    const decider = readFileSync(new URL("../exits.ts", import.meta.url), "utf8");
    expect(decider).not.toMatch(/trading_state|isRunning/);
  });
  it("arming a pullback strategy requires the auto-exit agreement on the server", () => {
    const src = readFileSync(new URL("../../lib/strategy.functions.ts", import.meta.url), "utf8");
    expect(src).toMatch(/kind === "pullback" && !target\.auto_exit_agreed_at/);
  });
});
