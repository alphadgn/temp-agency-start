import { describe, expect, it } from "vitest";

import { rsi } from "@/domain/indicators";
import { strategyRuleSchema, ruleHasExits, rsiBuyBelowOf, rsiSellAboveOf, type StrategyRule } from "@/domain/strategy";
import { evaluateSpotRule } from "@/domain/rule-check";
import { setRsiLevels } from "@/domain/stake";
import { decideRuleExit, type RuleExitParams } from "@/domain/exits";
import { adjudicate, parseIntent } from "@/domain/supervisor";
import { contextFor, ownerMandateContext } from "@/domain/desk";

const rule = (extra: Record<string, unknown> = {}): StrategyRule =>
  strategyRuleSchema.parse({
    asset: "BTC", direction: "any", min_days: 1, max_days: 30, min_liquidity_usd: 0, min_volume24h_usd: 0,
    edge_floor_points: 6, max_stake_usd: 6, max_shares: 200, outcome: "auto", max_open_positions: 3,
    daily_cap_usd: 150, slippage_points: 3, notes: "", spot_edge_floor_points: 1.5, stop_loss_pct: 5, trailing_stop_pct: 5,
    ...extra,
  });

const facts = (edgePoints: number, rsiNow: number | null) => ({
  asset: "BTC", edgePoints, calibratedPmPoints: 0, costUsd: 6, volume: 0.0001, spreadBps: 1,
  volume24hUsd: null, depthUsd: null, openPositions: 0, spentTodayCents: 0,
  symbolExposureCents: 0, bucketExposureCents: 0, rsi: rsiNow,
});

describe("RSI(14)", () => {
  it("is null with fewer than 15 closes", () => {
    expect(rsi(Array.from({ length: 14 }, (_, i) => 100 + i))).toBeNull();
  });
  it("is 100 when every move is up and 0 when every move is down", () => {
    expect(rsi(Array.from({ length: 20 }, (_, i) => 100 + i))).toBe(100);
    expect(rsi(Array.from({ length: 20 }, (_, i) => 100 - i))).toBe(0);
  });
  it("reads near 50 when gains and losses alternate", () => {
    const closes = Array.from({ length: 30 }, (_, i) => (i % 2 === 0 ? 100 : 101));
    const v = rsi(closes)!;
    expect(v).toBeGreaterThan(45);
    expect(v).toBeLessThan(55);
  });
});

describe("RSI defaults", () => {
  it("a rule that does not say buys at 30 and sells at 70", () => {
    expect(rsiBuyBelowOf(rule())).toBe(30);
    expect(rsiSellAboveOf(rule())).toBe(70);
  });
  it("0 switches the buy off and 100 switches the sell off", () => {
    expect(rsiBuyBelowOf(rule({ rsi_buy_below: 0 }))).toBeNull();
    expect(rsiSellAboveOf(rule({ rsi_sell_above: 100 }))).toBeNull();
  });
  it("the RSI sell puts a rule on the exits engine", () => {
    expect(ruleHasExits(rule({ stop_loss_pct: null, trailing_stop_pct: null }))).toBe(true);
    expect(ruleHasExits(rule({ stop_loss_pct: null, trailing_stop_pct: null, rsi_sell_above: 100 }))).toBe(false);
  });
});

describe("RSI oversold is an extra way into a buy", () => {
  it("a 0.5% dip under the 1.5% floor buys when RSI is 28", () => {
    const ev = evaluateSpotRule(rule(), facts(0.5, 28));
    expect(ev.pass).toBe(true);
    expect(ev.trigger).toBe("rsi");
  });
  it("the same dip with RSI 45 does not buy", () => {
    expect(evaluateSpotRule(rule(), facts(0.5, 45)).pass).toBe(false);
  });
  it("RSI unknown never opens a buy", () => {
    expect(evaluateSpotRule(rule(), facts(0.5, null)).pass).toBe(false);
  });
  it("a 2% dip still buys on the mean whatever RSI says", () => {
    const ev = evaluateSpotRule(rule(), facts(2, 60));
    expect(ev.pass).toBe(true);
    expect(ev.trigger).toBe("mean");
  });
  it("breakouts only never takes an oversold buy", () => {
    expect(evaluateSpotRule(rule({ spot_entry: "breakout" }), facts(0.5, 20)).pass).toBe(false);
  });
  it("RSI buy off (0) does not buy at RSI 20", () => {
    expect(evaluateSpotRule(rule({ rsi_buy_below: 0 }), facts(0.5, 20)).pass).toBe(false);
  });
  it("the caps still refuse an RSI buy", () => {
    expect(evaluateSpotRule(rule(), { ...facts(0.5, 20), openPositions: 3 }).pass).toBe(false);
  });
});

describe("the supervisor re-checks an RSI entry", () => {
  const now = Date.UTC(2026, 9, 21);
  const ctx = ownerMandateContext(contextFor(25, [], "floor", now, now + 365 * 86_400_000), {
    desk: "floor", edgeFloorPoints: 1.5, dailyCapUsd: 150, ownerCleared: true,
  });
  const intent = (rsiSignal?: { rsi: number; buyBelow: number }) => {
    const p = parseIntent({
      kind: "spot_buy", tempId: 25, market: "XBT/USDC spot (Kraken)", questionId: "kraken:XBT/USDC", pair: "XBT/USDC",
      limitCents: 6_000_000, volume: 0.0001, edgePoints: 0.5, rationale: "t", stopCents: 5_700_000, feeRate: 0.004,
      ...(rsiSignal ? { rsiSignal } : {}),
    });
    if (!p.ok) throw new Error(p.reason);
    return p.intent;
  };
  it("a 0.5pt edge with no RSI signal is under the floor", () => {
    expect(adjudicate(intent(), ctx, now).kind).not.toBe("approved");
  });
  it("an RSI 28 at or below 30 passes the floor", () => {
    expect(adjudicate(intent({ rsi: 28, buyBelow: 30 }), ctx, now).kind).toBe("approved");
  });
  it("an RSI signal above its own level does not pass", () => {
    expect(adjudicate(intent({ rsi: 35, buyBelow: 30 }), ctx, now).kind).not.toBe("approved");
  });
});

describe("RSI overbought sells only in profit after fees", () => {
  const params: RuleExitParams = { kind: "rule_exits", stop_loss_pct: 5, take_profit_pct: 3, trailing_stop_pct: null, max_hold_hours: null, rsi_sell_above: 70, timeframe_minutes: 5 };
  const pos = { openedQty: 1, remainingQty: 1, entry: 100, stop: 95, target: 103, lastBreakoutHigh: null, trimsDone: 0, openedAt: 0 };
  const candle = (c: number) => [{ t: 1, o: c, h: c, l: c, c, v: 1 }];

  it("sells at RSI 75 with the close 1.5% above the entry", () => {
    const a = decideRuleExit({ position: pos, candles: candle(101.5), params, now: 1000, rsi: 75, feeRate: 0.004 });
    expect(a.kind === "sell_all" && a.reason).toBe("rsi_overbought");
  });
  it("holds at RSI 75 when the close is above the entry but not after fees", () => {
    expect(decideRuleExit({ position: pos, candles: candle(100.5), params, now: 1000, rsi: 75, feeRate: 0.004 }).kind).toBe("hold");
  });
  it("holds at RSI 65", () => {
    expect(decideRuleExit({ position: pos, candles: candle(102), params, now: 1000, rsi: 65, feeRate: 0.004 }).kind).toBe("hold");
  });
  it("the 3% take-profit still sells whatever RSI says", () => {
    const a = decideRuleExit({ position: pos, candles: candle(103.2), params, now: 1000, rsi: 40, feeRate: 0.004 });
    expect(a.kind === "sell_all" && a.reason).toBe("target");
  });
  it("a row saved before RSI never sells on RSI", () => {
    const { rsi_sell_above: _, ...old } = params;
    expect(decideRuleExit({ position: pos, candles: candle(102), params: old, now: 1000, rsi: 90, feeRate: 0.004 }).kind).toBe("hold");
  });
});

describe("setting RSI levels", () => {
  it("refuses a buy level at or above the sell level", () => {
    expect(setRsiLevels([rule()], 70, 70).ok).toBe(false);
  });
  it("keeps stake, caps and stop", () => {
    const r = setRsiLevels([rule()], 25, 75);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect([r.rules[0]!.rsi_buy_below, r.rules[0]!.rsi_sell_above, r.rules[0]!.max_stake_usd, r.rules[0]!.stop_loss_pct]).toEqual([25, 75, 6, 5]);
  });
});
