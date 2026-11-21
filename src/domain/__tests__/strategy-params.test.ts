import { describe, expect, it } from "vitest";

import { spotIndicatorsOf, strategyRuleSchema, type StrategyRule } from "@/domain/strategy";
import { evaluateSpotRule, type SpotFacts } from "@/domain/rule-check";
import { assessSpot } from "@/domain/kraken";
import { rsi, sessionVwap, swings, resistanceLadder, volumeDryUpAndReturn, type Candle } from "@/domain/indicators";
import { decideExit, decideRuleExit, decideShortExit, positionExitPlan, ruleExitParamsOf, type PositionState } from "@/domain/exits";
import { effectiveDailyCapUsd, symbolCapUsd } from "@/domain/desk-run";
import { takeProfitShortfall } from "@/domain/fees";
import { evaluatePullback, pullbackParamsSchema, pullbackSize } from "@/domain/pullback";
import { evaluateShortEntry, shortParamsSchema } from "@/domain/short";
import { REENTRY_PARAMS, reentryPatch } from "@/domain/strategy-params";

/* ---------------------------------------------------------------- Re-entry */

const rule = (over: Partial<Record<keyof StrategyRule, unknown>> = {}): StrategyRule =>
  strategyRuleSchema.parse({
    asset: "BTC", direction: "any", min_days: 0, max_days: 0, min_liquidity_usd: 0, min_volume24h_usd: 0,
    edge_floor_points: 0, max_stake_usd: 6, max_shares: 200, outcome: "auto", max_open_positions: 3,
    daily_cap_usd: 150, slippage_points: 0, notes: "", spot_edge_floor_points: 1.5, slippage_bps: 50,
    stop_loss_pct: 5, trailing_stop_pct: 5, take_profit_pct: 3,
    ...over,
  });

const facts = (over: Partial<SpotFacts> = {}): SpotFacts => ({
  asset: "BTC", edgePoints: 2, calibratedPmPoints: 0, costUsd: 6, volume: 0.0001, spreadBps: 5,
  volume24hUsd: 1_000_000, depthUsd: 100_000, openPositions: 0, spentTodayCents: 0,
  symbolExposureCents: 0, bucketExposureCents: 0, rsi: 50, ...over,
});

const passes = (r: StrategyRule, f: SpotFacts = facts()) => evaluateSpotRule(r, f).pass;

describe("Re-entry: every entry setting changes the evaluator's answer", () => {
  it("entry distance from the mean", () => {
    expect(passes(rule({ spot_edge_floor_points: 1.5 }))).toBe(true);
    expect(passes(rule({ spot_edge_floor_points: 2.5 }))).toBe(false);
  });
  it("entry side", () => {
    expect(passes(rule({ spot_entry: "both" }), facts({ edgePoints: -2 }))).toBe(true);
    expect(passes(rule({ spot_entry: "dip" }), facts({ edgePoints: -2 }))).toBe(false);
  });
  it("RSI buy level", () => {
    const f = facts({ edgePoints: 0, rsi: 28 });
    expect(passes(rule({ rsi_buy_below: 30 }), f)).toBe(true);
    expect(passes(rule({ rsi_buy_below: 25 }), f)).toBe(false);
    expect(passes(rule({ rsi_buy_below: 0 }), f)).toBe(false);
  });
  it("entry logic: and needs both signals", () => {
    const f = facts({ edgePoints: 2, rsi: 50 });
    expect(passes(rule({ entry_logic: "or" }), f)).toBe(true);
    expect(passes(rule({ entry_logic: "and" }), f)).toBe(false);
    expect(passes(rule({ entry_logic: "and" }), facts({ edgePoints: 2, rsi: 25 }))).toBe(true);
  });
  it("mean lookback and candle interval change the mean, so the entry", () => {
    // 30 closes: 20 at 110, then 10 at 100. The last 10 average 100; the last 20 average 105.
    const closes = [...Array(20).fill(110), ...Array(10).fill(100)];
    const edgeFor = (r: StrategyRule) => {
      const a = assessSpot({ pair: "XBT/USDC", bid: 99.9, ask: 100, closes, sigma: null, barsPerYear: 8760, meanBars: spotIndicatorsOf(r).meanBars });
      if (!a.ok) throw new Error(a.reason);
      return a.assessment.edgePoints;
    };
    const short = rule({ mean_lookback_hours: 10 });
    const long = rule({ mean_lookback_hours: 20 });
    expect(passes(short, facts({ edgePoints: edgeFor(short) }))).toBe(false);
    expect(passes(long, facts({ edgePoints: edgeFor(long) }))).toBe(true);
    expect(spotIndicatorsOf(rule({ candle_interval_minutes: 15, mean_lookback_hours: 20 })).meanBars).toBe(80);
    expect(spotIndicatorsOf(rule({ candle_interval_minutes: 240, mean_lookback_hours: 20 })).meanBars).toBe(5);
  });
  it("RSI period changes the RSI read", () => {
    const closes = [100, 101, 102, 101, 100, 99, 98, 99, 100, 99, 98, 97, 96, 95, 94, 93, 92, 91, 90, 89, 88, 90];
    const fast = rsi(closes, spotIndicatorsOf(rule({ rsi_period: 3 })).rsiPeriod)!;
    const slow = rsi(closes, spotIndicatorsOf(rule({ rsi_period: 14 })).rsiPeriod)!;
    expect(fast).not.toBeCloseTo(slow, 1);
    const r = rule({ rsi_buy_below: 30 });
    expect(passes(r, facts({ edgePoints: 0, rsi: Math.min(fast, slow) }))).not.toBe(passes(r, facts({ edgePoints: 0, rsi: Math.max(fast, slow) })));
  });
  it("stake per trade", () => {
    expect(passes(rule({ max_stake_usd: 6 }))).toBe(true);
    expect(passes(rule({ max_stake_usd: 5 }))).toBe(false);
  });
  it("max size per order", () => {
    expect(passes(rule({ max_shares: 1 }), facts({ volume: 0.5 }))).toBe(true);
    expect(passes(rule({ max_shares: 1 }), facts({ volume: 2 }))).toBe(false);
  });
  it("max open positions", () => {
    expect(passes(rule({ max_open_positions: 3 }), facts({ openPositions: 2 }))).toBe(true);
    expect(passes(rule({ max_open_positions: 2 }), facts({ openPositions: 2 }))).toBe(false);
  });
  it("daily cap", () => {
    expect(passes(rule({ daily_cap_usd: 150 }), facts({ spentTodayCents: 14_000 }))).toBe(true);
    expect(passes(rule({ daily_cap_usd: 145 }), facts({ spentTodayCents: 14_000 }))).toBe(false);
  });
  it("a daily cap larger than the account is clamped to the free cash", () => {
    expect(effectiveDailyCapUsd(150, 30, 0)).toEqual({ usd: 30, limitedByBalance: true });
    expect(effectiveDailyCapUsd(150, null, 0)).toEqual({ usd: 150, limitedByBalance: false });
    expect(passes(rule({ daily_cap_usd: 150 }), facts({ availableUsd: 5 }))).toBe(false);
    expect(passes(rule({ daily_cap_usd: 150 }), facts({ availableUsd: 30 }))).toBe(true);
  });
  it("per-coin cap: blank means one trade's stake, so no stacking", () => {
    expect(symbolCapUsd(rule({ max_stake_usd: 6, max_symbol_exposure_usd: null }))).toBe(6);
    expect(passes(rule({ max_symbol_exposure_usd: null }), facts({ symbolExposureCents: 600 }))).toBe(false);
    expect(passes(rule({ max_symbol_exposure_usd: 12 }), facts({ symbolExposureCents: 600 }))).toBe(true);
  });
  it("per-pair cap", () => {
    expect(passes(rule({ max_symbol_exposure_usd: 100, max_bucket_exposure_usd: 12 }), facts({ bucketExposureCents: 600 }))).toBe(true);
    expect(passes(rule({ max_symbol_exposure_usd: 100, max_bucket_exposure_usd: 10 }), facts({ bucketExposureCents: 600 }))).toBe(false);
  });
  it("max spread, and slippage when max spread is blank", () => {
    expect(passes(rule({ max_spread_bps: 10 }), facts({ spreadBps: 20 }))).toBe(false);
    expect(passes(rule({ max_spread_bps: 30 }), facts({ spreadBps: 20 }))).toBe(true);
    expect(passes(rule({ slippage_bps: 15 }), facts({ spreadBps: 20 }))).toBe(false);
  });
  it("24h volume floor", () => {
    expect(passes(rule({ min_volume24h_usd: 500_000 }))).toBe(true);
    expect(passes(rule({ min_volume24h_usd: 5_000_000 }))).toBe(false);
  });
  it("book depth floor", () => {
    expect(passes(rule({ min_liquidity_usd: 50_000 }))).toBe(true);
    expect(passes(rule({ min_liquidity_usd: 500_000 }))).toBe(false);
  });
  it("take-profit must clear 0.80% fees each side plus slippage", () => {
    expect(takeProfitShortfall(3, 50)).toBeNull();
    expect(takeProfitShortfall(1.3, 50)).not.toBeNull();
    expect(passes(rule({ take_profit_pct: 1 }))).toBe(false);
    expect(passes(rule({ take_profit_pct: 3 }))).toBe(true);
  });
  it("only the listed settings can be patched", () => {
    const patch = reentryPatch({ asset: "ETH", take_profit_pct: 0, max_symbol_exposure_usd: "" });
    expect(patch).toEqual({ take_profit_pct: null, max_symbol_exposure_usd: null });
    expect(REENTRY_PARAMS.some((p) => p.key === "edge_floor_points" || p.key === "slippage_points")).toBe(false);
  });
});

const pos = (over: Partial<PositionState> = {}): PositionState => ({
  openedQty: 1, remainingQty: 1, entry: 100, stop: 95, target: 103, lastBreakoutHigh: null, trimsDone: 0, openedAt: 0, ...over,
});
const candle = (h: number, l: number, c: number, t = 0, v = 1, o = c): Candle => ({ t, o, h, l, c, v });

describe("Re-entry: every exit setting changes the exit decision", () => {
  const xr = (o: Partial<StrategyRule> = {}) => rule({ trailing_stop_pct: null, ...o });
  const exitFor = (r: StrategyRule, last: Candle, now = 3_600_000, rsiNow: number | null = null) => {
    const plan = positionExitPlan(ruleExitParamsOf(r, r.rsi_sell_above ?? null), 100);
    return decideRuleExit({ position: pos({ stop: plan.stop, target: plan.target }), candles: [last], params: plan.params, now, rsi: rsiNow, feeRate: 0.004 }).kind;
  };
  it("stop-loss", () => {
    expect(exitFor(xr({ stop_loss_pct: 5 }), candle(101, 96, 100))).toBe("hold");
    expect(exitFor(xr({ stop_loss_pct: 3 }), candle(101, 96, 100))).toBe("sell_all");
  });
  it("take-profit", () => {
    expect(exitFor(xr({ take_profit_pct: 3 }), candle(102, 99, 101))).toBe("hold");
    expect(exitFor(xr({ take_profit_pct: 1.5 }), candle(102, 99, 101))).toBe("sell_all");
  });
  it("trailing stop", () => {
    expect(exitFor(xr({ trailing_stop_pct: null }), candle(102, 100, 101))).toBe("hold");
    expect(exitFor(xr({ trailing_stop_pct: 2 }), candle(102, 100, 101))).toBe("raise_stop");
  });
  it("max hold", () => {
    expect(exitFor(xr({ max_hold_hours: 2, force_exit_at_max_hold: true }), candle(101, 99, 100))).toBe("hold");
    expect(exitFor(xr({ max_hold_hours: 1, force_exit_at_max_hold: true }), candle(101, 99, 100))).toBe("sell_all");
  });
  it("minimum profit to exit and force exit", () => {
    // flat at max hold: holds unless forced
    expect(exitFor(xr({ max_hold_hours: 1 }), candle(101, 99, 100))).toBe("hold");
    expect(exitFor(xr({ max_hold_hours: 1, force_exit_at_max_hold: true }), candle(101, 99, 100))).toBe("sell_all");
    // +2% at max hold: sells at a 0.3% minimum, holds at a 2% minimum
    expect(exitFor(xr({ max_hold_hours: 1, min_profit_pct: 0.3 }), candle(102.5, 101, 102))).toBe("sell_all");
    expect(exitFor(xr({ max_hold_hours: 1, min_profit_pct: 2 }), candle(102.5, 101, 102))).toBe("hold");
  });
  it("RSI sell level", () => {
    expect(exitFor(xr({ rsi_sell_above: 80 }), candle(102, 100, 102), 3_600_000, 75)).toBe("hold");
    expect(exitFor(xr({ rsi_sell_above: 70 }), candle(102, 100, 102), 3_600_000, 75)).toBe("sell_all");
  });
  it("exit candles, RSI period and candle interval carry onto the position", () => {
    const p = ruleExitParamsOf(rule({ exit_candle_minutes: 15, rsi_period: 7, candle_interval_minutes: 240 }), 70);
    expect(p.timeframe_minutes).toBe(15);
    expect(p.rsi_period).toBe(7);
    expect(p.rsi_interval_minutes).toBe(240);
    expect(ruleExitParamsOf(rule(), 70).timeframe_minutes).toBe(5);
  });
});

/* ---------------------------------------------------------------- Pullback */

// A rise to a swing high of 110 at candle 20, a pullback, and a trigger at 100.
function pullbackSeries(): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < 40; i++) {
    const c = i <= 20 ? 90 + i * 0.95 : 109 - (i - 20) * 0.45;
    out.push(candle(c + 0.5 + (i === 20 ? 0.5 : 0), c - 0.5, c, i * 300_000, 10));
  }
  return out;
}
const pb = (over: Record<string, unknown> = {}) => pullbackParamsSchema.parse(over);
const range = (over: Record<string, unknown>) =>
  evaluatePullback({ intraday: pullbackSeries(), daily: [], params: pb(over), feeRate: 0.004 }).items.find((i) => i.name === "Range")?.pass;

describe("Perfect Pullback: every setting changes the result", () => {
  it("minimum reward:risk", () => {
    expect(range({ min_reward_risk: 1 })).toBe(true);
    expect(range({ min_reward_risk: 20 })).toBe(false);
  });
  it("stop buffer", () => {
    const a = evaluatePullback({ intraday: pullbackSeries(), daily: [], params: pb({ stop_buffer_pct: 0.1 }), feeRate: 0.004 });
    const b = evaluatePullback({ intraday: pullbackSeries(), daily: [], params: pb({ stop_buffer_pct: 2 }), feeRate: 0.004 });
    expect(a.stop).not.toBe(b.stop);
  });
  it("candles needed", () => {
    expect(evaluatePullback({ intraday: pullbackSeries(), daily: [], params: pb({ min_candles: 30 }), feeRate: 0 }).items.length).toBe(3);
    expect(evaluatePullback({ intraday: pullbackSeries(), daily: [], params: pb({ min_candles: 60 }), feeRate: 0 }).items.length).toBe(0);
  });
  it("fast and slow EMA lengths", () => {
    const up = (over: Record<string, unknown>) => evaluatePullback({ intraday: pullbackSeries(), daily: [], params: pb(over), feeRate: 0 }).items.find((i) => i.name === "Uptrend")!.text;
    expect(up({ ema_fast: 9, ema_slow: 20 })).toContain("9>20");
    expect(up({ ema_fast: 5, ema_slow: 30 })).toContain("5>30");
  });
  it("resistance sources and daily MA period", () => {
    const series = pullbackSeries();
    const all = resistanceLadder({ entry: 100, intraday: series, daily: [] });
    const roundOnly = resistanceLadder({ entry: 100, intraday: series, daily: [], sources: ["round_number"] });
    expect(all.length).toBeGreaterThan(roundOnly.length);
    const daily = Array.from({ length: 30 }, (_, i) => candle(200, 100, 100 + i * 5, i * 86_400_000));
    const ma10 = resistanceLadder({ entry: 50, intraday: [], daily, sources: ["daily_ma"], dailyMaPeriod: 10 })[0]!.price;
    const ma20 = resistanceLadder({ entry: 50, intraday: [], daily, sources: ["daily_ma"], dailyMaPeriod: 20 })[0]!.price;
    expect(ma10).not.toBe(ma20);
  });
  it("swing lookback", () => {
    const wiggly = [5, 6, 5, 7, 5, 6, 5, 8, 5, 6, 5].map((h, i) => candle(h, 4, 4.5, i));
    expect(swings(wiggly, 1).highs.length).toBeGreaterThan(swings(wiggly, 3).highs.length);
  });
  it("VWAP session", () => {
    const day = 86_400_000;
    const candles = [candle(10, 10, 10, day - 3_600_000, 100), candle(20, 20, 20, day + 3_600_000, 1)];
    expect(sessionVwap(candles, "utc_day")).toBe(20);
    expect(sessionVwap(candles, "rolling_24h")).not.toBe(20);
  });
  it("volume window and dry-up / return multiples", () => {
    const vols = [10, 10, 10, 6, 8, 8, 9];
    const cs = vols.map((v, i) => candle(1, 1, 1, i, v));
    expect(volumeDryUpAndReturn(cs, 3, 1, 1).ok).toBe(true);
    expect(volumeDryUpAndReturn(cs, 3, 0.5, 1).ok).toBe(false);
    expect(volumeDryUpAndReturn(cs, 3, 1, 2).ok).toBe(false);
    expect(volumeDryUpAndReturn(cs, 2, 1, 1).ok).not.toBe(volumeDryUpAndReturn(cs, 3, 1, 1).ok);
  });
  it("risk per trade", () => {
    expect(pullbackSize({ entry: 100, stop: 95, maxStakeUsd: 1000, riskUsd: 10 })).toBe(2);
    expect(pullbackSize({ entry: 100, stop: 95, maxStakeUsd: 1000, riskUsd: 5 })).toBe(1);
  });
  it("exit settings: trim, topping tail wick, average volume period, target and max hold", () => {
    // min_profit_pct 0: these cases test the wick, volume and trim settings, not the profit gate.
    const base = { trim_pct: 33, topping_tail_wick_ratio: 2, exit_at_target: true, max_hold_hours: 24, min_profit_pct: 0 };
    const p = pos({ stop: 90, target: 120, lastBreakoutHigh: 101 });
    const breakout = [candle(103, 101, 102, 0, 1, 101.5)];
    const trim = (over: object) => decideExit({ position: p, candles: breakout, params: { ...base, ...over }, orderMin: 0.0001, now: 0 });
    expect(trim({ trim_pct: 33 }).kind).toBe("trim");
    expect(trim({ trim_pct: 0 }).kind).toBe("raise_stop");
    const tail = [...Array(5).fill(candle(101, 99, 100, 0, 1)), candle(110, 100, 102.5, 0, 5, 100.5)];
    const tailFor = (over: object) => decideExit({ position: pos({ stop: 90, target: null }), candles: tail, params: { ...base, ...over }, orderMin: 0, now: 0 }).kind;
    expect(tailFor({ topping_tail_wick_ratio: 2 })).toBe("sell_all");
    expect(tailFor({ topping_tail_wick_ratio: 20 })).not.toBe("sell_all");
    // Before the tail: five candles of volume 1, then one of 10. The tail trades 5.
    const tailVol = [...Array(5).fill(candle(101, 99, 100, 0, 1)), candle(101, 99, 100, 0, 10), candle(110, 100, 102.5, 0, 5, 100.5)];
    const volFor = (n: number) => decideExit({ position: pos({ stop: 90, target: null }), candles: tailVol, params: { ...base, avg_volume_period: n }, orderMin: 0, now: 0 }).kind;
    expect(volFor(1)).not.toBe("sell_all");
    expect(volFor(6)).toBe("sell_all");
    expect(decideExit({ position: pos({ stop: 90, target: 102 }), candles: [candle(103, 100, 101)], params: { ...base, exit_at_target: true }, orderMin: 0, now: 0 }).kind).toBe("sell_all");
    expect(decideExit({ position: pos({ stop: 90, target: 102 }), candles: [candle(103, 100, 101)], params: { ...base, exit_at_target: false }, orderMin: 0, now: 0 }).kind).not.toBe("sell_all");
    expect(decideExit({ position: pos({ stop: 90 }), candles: [candle(101, 99, 100)], params: { ...base, max_hold_hours: 1, force_exit_at_max_hold: true }, orderMin: 0, now: 3_600_000 }).kind).toBe("sell_all");
    expect(decideExit({ position: pos({ stop: 90 }), candles: [candle(101, 99, 100)], params: { ...base, max_hold_hours: 1 }, orderMin: 0, now: 3_600_000 }).kind).toBe("hold");
    expect(decideExit({ position: pos({ stop: 90 }), candles: [candle(101, 99, 100)], params: { ...base, max_hold_hours: 2, force_exit_at_max_hold: true }, orderMin: 0, now: 3_600_000 }).kind).toBe("hold");
  });
});

/* ------------------------------------------------------------------- Short */

const sp = (over: Record<string, unknown> = {}) => shortParamsSchema.parse(over);
const shortPasses = (over: Record<string, unknown>, f: { bid?: number; rsi?: number | null; open?: number; spent?: number; ask?: number } = {}) =>
  evaluateShortEntry({ pairId: "XBT/USDC", mean: 100, bid: f.bid ?? 102, ask: f.ask ?? 102.02, rsi: f.rsi ?? 50, params: sp(over), openShorts: f.open ?? 0, spentTodayUsd: f.spent ?? 0, pairBusy: false }).pass;

describe("Short (paper): every setting changes the result", () => {
  it("entry distance above the mean", () => {
    expect(shortPasses({ entry_pct: 1.5 })).toBe(true);
    expect(shortPasses({ entry_pct: 3 })).toBe(false);
  });
  it("RSI level and entry logic", () => {
    expect(shortPasses({ entry_pct: 5, rsi_enter_above: 70 }, { rsi: 75 })).toBe(true);
    expect(shortPasses({ entry_pct: 5, rsi_enter_above: 80 }, { rsi: 75 })).toBe(false);
    expect(shortPasses({ entry_logic: "or" }, { rsi: 50 })).toBe(true);
    expect(shortPasses({ entry_logic: "and" }, { rsi: 50 })).toBe(false);
  });
  it("max spread, max open, daily cap", () => {
    expect(shortPasses({ slippage_bps: 1 })).toBe(false);
    expect(shortPasses({ max_open_positions: 1 }, { open: 1 })).toBe(false);
    expect(shortPasses({ daily_cap_usd: 10, stake_usd: 6 }, { spent: 6 })).toBe(false);
    expect(shortPasses({ daily_cap_usd: 150, stake_usd: 6 }, { spent: 6 })).toBe(true);
  });
  it("mean lookback, candle interval and RSI period are validated", () => {
    expect(() => sp({ candle_interval_minutes: 240, mean_lookback_hours: 10 })).toThrow();
    expect(sp({ candle_interval_minutes: 15, mean_lookback_hours: 20, rsi_period: 7 }).rsi_period).toBe(7);
  });
  it("short exits: stop above, target below, trailing, max hold", () => {
    const params = (over: Partial<{ stop_loss_pct: number; take_profit_pct: number; trailing_stop_pct: number | null; max_hold_hours: number | null; force_exit_at_max_hold: boolean }>) =>
      ruleExitParamsOf({ stop_loss_pct: 5, take_profit_pct: 3, trailing_stop_pct: null, max_hold_hours: null, ...over }, null);
    const at = (p: ReturnType<typeof params>, c: Candle, now = 0) =>
      decideShortExit({ position: pos({ stop: 100 * (1 + (p.stop_loss_pct ?? 0) / 100), target: 100 * (1 - (p.take_profit_pct ?? 0) / 100) }), candles: [c], params: p, now }).kind;
    expect(at(params({ stop_loss_pct: 5 }), candle(104, 99, 100))).toBe("hold");
    expect(at(params({ stop_loss_pct: 3 }), candle(104, 99, 100))).toBe("sell_all");
    expect(at(params({ take_profit_pct: 3 }), candle(101, 98, 99))).toBe("hold");
    expect(at(params({ take_profit_pct: 1 }), candle(101, 98, 99))).toBe("sell_all");
    expect(at(params({ trailing_stop_pct: 2 }), candle(100, 98.5, 99))).toBe("raise_stop");
    expect(at(params({ max_hold_hours: 1 }), candle(101, 99, 100), 3_600_000)).toBe("hold");
    expect(at(params({ max_hold_hours: 1, force_exit_at_max_hold: true }), candle(101, 99, 100), 3_600_000)).toBe("sell_all");
  });
});
