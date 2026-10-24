import { describe, expect, it } from "vitest";

import { analogues, monteCarlo, regimeSplit, rng, tradeStats, walkForward, type Candle, type TradeLike } from "../probability";
import { REENTRY_SIM_DEFAULTS, simulateReentry } from "../strategy-backtest";
import { p95Notional, aggregateFlowBars, type SidedTrade } from "../order-flow";
import { signalChecks } from "../signals";
import { strategyRuleSchema } from "../strategy";

const H = 3_600_000;
const DAY = 86_400_000;
function walk(n: number, seed = 1, drift = 0): Candle[] {
  const r = rng(seed);
  let c = 100;
  return Array.from({ length: n }, (_, i) => {
    const o = c;
    c = Math.max(1, c * Math.exp(drift + (r() - 0.5) * 0.02));
    return { t: i * H, o, h: Math.max(o, c) * 1.002, l: Math.min(o, c) * 0.998, c };
  });
}
const trade = (i: number, pnl: number): TradeLike => ({ pair: "X", openedAt: i * DAY, closedAt: i * DAY + H, pnlUsd: pnl });

describe("trade stats", () => {
  it("win rate, expectancy, profit factor and drawdown", () => {
    const s = tradeStats([trade(0, 2), trade(1, -1), trade(2, -1), trade(3, 3)]);
    expect(s.trades).toBe(4);
    expect(s.winRate).toBe(0.5);
    expect(s.expectancyUsd).toBe(0.75);
    expect(s.profitFactor).toBe(2.5);
    expect(s.maxDrawdownUsd).toBe(2);
  });
});

describe("walk-forward", () => {
  it("judges each window only on trades it did not train on", () => {
    const good = Array.from({ length: 800 }, (_, i) => trade(i, i % 3 === 0 ? -1 : 1));
    const bad = Array.from({ length: 800 }, (_, i) => trade(i, i % 3 === 0 ? 1 : -1));
    const wf = walkForward({ good, bad }, { trainDays: 365, testDays: 90, fromMs: 0, toMs: 800 * DAY });
    expect(wf.windows.length).toBeGreaterThan(2);
    expect(wf.windows.every((w) => w.chosen === "good")).toBe(true);
    for (const w of wf.windows) expect(w.testFrom).toBe(w.trainFrom + 365 * DAY);
    expect(wf.outOfSample.trades).toBe(wf.windows.reduce((s, w) => s + w.testTrades, 0));
    expect(wf.outOfSample.expectancyUsd!).toBeGreaterThan(0);
  });
});

describe("Monte Carlo", () => {
  it("runs 5,000 resamples and a losing strategy loses with high probability", () => {
    const losing = Array.from({ length: 300 }, (_, i) => trade(i, i % 4 === 0 ? 1 : -1));
    const mc = monteCarlo(losing, { startEquityUsd: 100, floorUsd: 30 });
    expect(mc.resamples).toBe(5000);
    expect(mc.pLoss90!).toBeGreaterThan(0.95);
    expect(mc.curves[0]!.p50).toBe(100);
    expect(mc.maxDrawdown!.p5).toBeLessThanOrEqual(mc.maxDrawdown!.p95);
  });
  it("is deterministic for a seed and says when there are too few trades", () => {
    const t = Array.from({ length: 50 }, (_, i) => trade(i, (i % 5) - 2));
    expect(monteCarlo(t, { startEquityUsd: 100, floorUsd: 30, resamples: 500, seed: 3 })).toEqual(monteCarlo(t, { startEquityUsd: 100, floorUsd: 30, resamples: 500, seed: 3 }));
    const few = monteCarlo(t.slice(0, 5), { startEquityUsd: 100, floorUsd: 30 });
    expect(few.pLoss30).toBeNull();
    expect(few.sampleTrades).toBe(5);
  });
});

describe("analogues", () => {
  it("replays the real stop and target from each neighbour, with a sample size and interval", () => {
    const bars = walk(3000, 5);
    const a = analogues(bars, { horizonBars: 24, stopPct: 1, targetPct: 1 });
    expect(a.k).toBe(20);
    expect(a.tp + a.sl + a.timeout).toBe(20);
    expect(a.pTpFirst).toBe(a.tp / 20);
    expect(a.pCi![0]).toBeLessThanOrEqual(a.pTpFirst!);
    expect(a.pCi![1]).toBeGreaterThanOrEqual(a.pTpFirst!);
  });
  it("a strong uptrend makes the target come first for longs", () => {
    const up = walk(3000, 9, 0.004);
    const a = analogues(up, { horizonBars: 48, stopPct: 3, targetPct: 3 });
    expect(a.pTpFirst!).toBeGreaterThan(0.8);
  });
  it("needs history: none for a short series", () => {
    expect(analogues(walk(50), { horizonBars: 24, stopPct: 1, targetPct: 1 }).pTpFirst).toBeNull();
  });
});

describe("regimes", () => {
  it("splits trades by volatility and trend at entry", () => {
    const bars = walk(3000, 2);
    const trades = Array.from({ length: 20 }, (_, i) => ({ pair: "X", openedAt: (500 + i * 100) * H, closedAt: (501 + i * 100) * H, pnlUsd: 1 }));
    const r = regimeSplit(trades, { X: bars });
    expect(Object.values(r.trend).reduce((s, x) => s + x.trades, 0)).toBe(20);
    expect(Object.values(r.volatility).reduce((s, x) => s + x.trades, 0)).toBe(20);
    expect(r.gamma).toBeNull();
  });
});

describe("Re-entry replay", () => {
  it("buys dips and exits at the stop or target", () => {
    const t = simulateReentry("X", walk(4000, 4), REENTRY_SIM_DEFAULTS, 0.004);
    expect(t.length).toBeGreaterThan(5);
    for (const x of t.filter((y) => y.reason === "target")) expect(x.exit).toBeGreaterThanOrEqual(x.entry * 1.03 - 1e-9);
  });
});

describe("large prints", () => {
  it("sums notional above the page's p95 trade size", () => {
    const trades: SidedTrade[] = Array.from({ length: 20 }, (_, i) => ({ price: 100, volume: i === 19 ? 50 : 1, timeMs: 1000 + i, side: "b", tradeId: i + 1 }));
    const p95 = p95Notional(trades)!;
    expect(p95).toBe(100);
    const [bar] = aggregateFlowBars(trades, p95);
    expect(bar!.largeNotional).toBe(5000);
    expect(aggregateFlowBars(trades)[0]!.largeNotional).toBeUndefined();
  });
});

describe("signal filters", () => {
  it("are off by default: no extra rule check", () => {
    expect(signalChecks(null, {})).toEqual([]);
  });
  it("the analogue filter blocks below the threshold and when unavailable", () => {
    const f = { analogue_p_tp: { op: "gte" as const, value: 60 } };
    expect(signalChecks(f, { analogue_p_tp: { value: 55, at: 0, source: "s", n: 20 } })[0]!.pass).toBe(false);
    expect(signalChecks(f, { analogue_p_tp: { value: 65, at: 0, source: "s", n: 20 } })[0]!.pass).toBe(true);
    expect(signalChecks(f, {})[0]!.pass).toBe(false);
  });
  it("the rule schema refuses unknown signals and out-of-range thresholds", () => {
    const base = { asset: "BTC", direction: "above", min_days: 0, max_days: 30, min_liquidity_usd: 0, min_volume24h_usd: 0, edge_floor_points: 5, max_stake_usd: 4, max_shares: 200, outcome: "auto", max_open_positions: null, daily_cap_usd: 12, slippage_points: 2, notes: "" };
    expect(strategyRuleSchema.safeParse({ ...base, signal_filters: { nope: { op: "gte", value: 1 } } }).success).toBe(false);
    expect(strategyRuleSchema.safeParse({ ...base, signal_filters: { analogue_p_tp: { op: "gte", value: 120 } } }).success).toBe(false);
    expect(strategyRuleSchema.safeParse({ ...base, signal_filters: { analogue_p_tp: { op: "gte", value: 60 } } }).success).toBe(true);
  });
});
