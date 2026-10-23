import { describe, expect, it } from "vitest";

import type { Candle } from "../indicators";
import { decideExit, decideRuleExit, decideShortExit, formatPrice, netExitPct, profitGate, type ExitParams, type PositionState, type RuleExitParams } from "../exits";

const FEE = 0.004;
const H = 3_600_000;
const c = (t: number, o: number, h: number, l: number, cl: number, v = 10): Candle => ({ t, o, h, l, c: cl, v });

const pos = (over: Partial<PositionState> = {}): PositionState => ({
  openedQty: 1,
  remainingQty: 1,
  entry: 100,
  stop: 95,
  target: 103,
  lastBreakoutHigh: null,
  trimsDone: 0,
  openedAt: 0,
  ...over,
});

const rule = (over: Partial<RuleExitParams> = {}): RuleExitParams => ({
  kind: "rule_exits",
  stop_loss_pct: 5,
  take_profit_pct: 3,
  trailing_stop_pct: null,
  max_hold_hours: 24,
  rsi_sell_above: 70,
  timeframe_minutes: 5,
  min_profit_pct: 0.3,
  force_exit_at_max_hold: false,
  slippage_bps: 25,
  ...over,
});

describe("profit gate", () => {
  it("counts both fees and slippage", () => {
    // sell at 101: 101 x (1 - 0.004 - 0.0025) = 100.3435; cost 100.4 -> -0.056%
    expect(netExitPct({ side: "long", entry: 100, price: 101, feeRate: FEE, slippageBps: 25 })).toBeCloseTo(-0.0563, 3);
    expect(profitGate({ side: "long", entry: 100, price: 101, feeRate: FEE, slippageBps: 25, minProfitPct: 0.3 }).ok).toBe(false);
    expect(profitGate({ side: "long", entry: 100, price: 102, feeRate: FEE, slippageBps: 25, minProfitPct: 0.3 }).ok).toBe(true);
  });
});

describe("rule exits: loss vs profit", () => {
  it("stop-loss sells at a loss", () => {
    const a = decideRuleExit({ position: pos(), candles: [c(0, 97, 97, 94, 95)], params: rule(), now: H, feeRate: FEE });
    expect(a.kind === "sell_all" && a.reason).toBe("stop");
  });
  it("take-profit sells at the target", () => {
    const a = decideRuleExit({ position: pos(), candles: [c(0, 102, 103.5, 101, 103)], params: rule(), now: H, feeRate: FEE });
    expect(a.kind === "sell_all" && a.reason).toBe("target");
  });
  it("RSI sell holds at a loss", () => {
    const a = decideRuleExit({ position: pos(), candles: [c(0, 99, 99.5, 98, 99)], params: rule(), now: H, rsi: 80, feeRate: FEE });
    expect(a.kind).toBe("hold");
  });
  it("RSI sell holds when the profit is below min_profit_pct", () => {
    const a = decideRuleExit({ position: pos(), candles: [c(0, 100, 101, 100, 101)], params: rule(), now: H, rsi: 80, feeRate: FEE });
    expect(a.kind).toBe("hold");
  });
  it("RSI sell sells in profit", () => {
    const a = decideRuleExit({ position: pos(), candles: [c(0, 101, 102.5, 101, 102)], params: rule(), now: H, rsi: 80, feeRate: FEE });
    expect(a.kind === "sell_all" && a.reason).toBe("rsi_overbought");
  });
  it("raising min_profit_pct blocks the same RSI sell", () => {
    const a = decideRuleExit({ position: pos(), candles: [c(0, 101, 102.5, 101, 102)], params: rule({ min_profit_pct: 2 }), now: H, rsi: 80, feeRate: FEE });
    expect(a.kind).toBe("hold");
  });
  it("max hold keeps holding at a loss", () => {
    const a = decideRuleExit({ position: pos(), candles: [c(0, 98, 99, 97, 98)], params: rule(), now: 25 * H, feeRate: FEE });
    expect(a.kind).toBe("hold");
    expect(a.detail).toContain("keeps holding");
  });
  it("max hold sells in profit", () => {
    const a = decideRuleExit({ position: pos(), candles: [c(0, 101, 102.5, 101, 102)], params: rule(), now: 25 * H, feeRate: FEE });
    expect(a.kind === "sell_all" && a.reason).toBe("max_hold");
  });
  it("force exit at max hold sells even at a loss", () => {
    const a = decideRuleExit({ position: pos(), candles: [c(0, 98, 99, 97, 98)], params: rule({ force_exit_at_max_hold: true }), now: 25 * H, feeRate: FEE });
    expect(a.kind === "sell_all" && a.reason).toBe("max_hold");
  });
});

describe("Pullback exits: loss vs profit", () => {
  const params: ExitParams = { trim_pct: 33, topping_tail_wick_ratio: 2, exit_at_target: true, max_hold_hours: 24, min_profit_pct: 0.3, force_exit_at_max_hold: false, avg_volume_period: 3 };
  const quiet = [c(0, 100, 100.2, 99.8, 100, 1), c(1, 100, 100.2, 99.8, 100, 1), c(2, 100, 100.2, 99.8, 100, 1)];
  it("topping tail holds at a loss", () => {
    // upper wick 99.2 -> 101.5, body 99 -> 99.2, closes below entry
    const a = decideExit({ position: pos({ target: 110 }), candles: [...quiet, c(3, 99, 101.5, 98.9, 99.2, 50)], params, orderMin: 0, now: H, feeRate: FEE });
    expect(a.kind).toBe("hold");
  });
  it("topping tail sells in profit", () => {
    const a = decideExit({ position: pos({ target: 110 }), candles: [...quiet, c(3, 102, 105, 101.9, 102.2, 50)], params, orderMin: 0, now: H, feeRate: FEE });
    expect(a.kind === "sell_all" && a.reason).toBe("topping_tail");
  });
  it("trim at a loss only raises the stop", () => {
    const a = decideExit({ position: pos({ target: 110, lastBreakoutHigh: 99, stop: 90 }), candles: [...quiet, c(3, 99, 99.8, 99, 99.6, 1)], params, orderMin: 0, now: H, feeRate: FEE });
    expect(a.kind).toBe("raise_stop");
  });
  it("trim in profit sells part", () => {
    const a = decideExit({ position: pos({ target: 110, lastBreakoutHigh: 101, stop: 90 }), candles: [...quiet, c(3, 101.5, 102.6, 101.5, 102.5, 1)], params, orderMin: 0, now: H, feeRate: FEE });
    expect(a.kind).toBe("trim");
  });
  it("max hold holds at a loss, sells forced", () => {
    const loss = [...quiet, c(3, 99, 99.2, 98.8, 99, 1)];
    expect(decideExit({ position: pos({ target: 110 }), candles: loss, params, orderMin: 0, now: 25 * H, feeRate: FEE }).kind).toBe("hold");
    const forced = decideExit({ position: pos({ target: 110 }), candles: loss, params: { ...params, force_exit_at_max_hold: true }, orderMin: 0, now: 25 * H, feeRate: FEE });
    expect(forced.kind === "sell_all" && forced.reason).toBe("max_hold");
  });
  it("stop sells at a loss", () => {
    const a = decideExit({ position: pos({ target: 110 }), candles: [...quiet, c(3, 96, 96, 94, 95, 1)], params, orderMin: 0, now: H, feeRate: FEE });
    expect(a.kind === "sell_all" && a.reason).toBe("stop");
  });
});

describe("paper short exits: loss vs profit", () => {
  const short = pos({ stop: 105, target: 97 });
  it("max hold keeps holding a losing short", () => {
    expect(decideShortExit({ position: short, candles: [c(0, 101, 101.5, 100.5, 101)], params: rule(), now: 25 * H, feeRate: FEE }).kind).toBe("hold");
  });
  it("max hold covers a winning short", () => {
    const a = decideShortExit({ position: short, candles: [c(0, 98, 98.5, 97.5, 98)], params: rule(), now: 25 * H, feeRate: FEE });
    expect(a.kind === "sell_all" && a.reason).toBe("max_hold");
  });
  it("stop covers at a loss", () => {
    const a = decideShortExit({ position: short, candles: [c(0, 104, 105.5, 103, 105)], params: rule(), now: H, feeRate: FEE });
    expect(a.kind === "sell_all" && a.reason).toBe("stop");
  });
});

describe("price format", () => {
  it("rounds to tick precision with separators", () => {
    expect(formatPrice(2389.7819999999997)).toBe("2,389.78");
    expect(formatPrice(2389.7819999999997, 0.01)).toBe("2,389.78");
    expect(formatPrice(0.123456789)).toBe("0.123457");
  });
  it("notes never carry float noise", () => {
    const a = decideRuleExit({ position: pos({ stop: 2389.7819999999997, entry: 2500, target: null }), candles: [c(0, 2450, 2460, 2440, 2450)], params: rule({ rsi_sell_above: null }), now: H, feeRate: FEE });
    expect(a.detail).toContain("stop 2,389.78");
    expect(a.detail).not.toContain("2389.78199");
  });
});
