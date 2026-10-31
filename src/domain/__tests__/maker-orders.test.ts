import { describe, expect, it } from "vitest";
import {
  appTriggerSequence, cancelAfterAt, entryOrderOf, exitLegs, limitExpiry, ocoCancels, stationaryStop, trailActive, trailPlan,
} from "@/domain/maker-orders";
import { decideRuleExit, ruleExitLevels, ruleExitParamsOf, trailingLive } from "@/domain/exits";
import { rulesStopProblem } from "@/domain/stop-required";
import { strategyRuleSchema } from "@/domain/strategy";

describe("entry order type", () => {
  it("absent means today's marketable limit (market)", () => {
    expect(entryOrderOf({})).toEqual({ type: "market", cancelAfterBars: null });
    expect(entryOrderOf(null)).toEqual({ type: "market", cancelAfterBars: null });
  });
  it("post-only limit defaults to cancel after 3 bars", () => {
    expect(entryOrderOf({ entry_order_type: "limit_post_only" })).toEqual({ type: "limit_post_only", cancelAfterBars: 3 });
    expect(entryOrderOf({ entry_order_type: "limit_post_only", cancel_after_bars: 1 })).toEqual({ type: "limit_post_only", cancelAfterBars: 1 });
  });
  it("cancel time is N signal bars after placement", () => {
    expect(cancelAfterAt(0, 60, 3)).toBe(3 * 3_600_000);
  });
});

describe("cancel-after-N: missed and partial fills", () => {
  const base = { cancelAt: 1_000, volume: 1, windowMs: 3 * 3_600_000 };
  it("keeps resting before the time", () => {
    expect(limitExpiry({ ...base, now: 999, executed: 0 }).kind).toBe("resting");
  });
  it("unfilled at the time is missed", () => {
    const r = limitExpiry({ ...base, now: 1_000, executed: 0 });
    expect(r.kind).toBe("missed");
    if (r.kind === "missed") expect(r.detail).toContain("3 hours");
  });
  it("partly filled keeps the filled part", () => {
    const r = limitExpiry({ ...base, now: 1_000, executed: 0.4 });
    expect(r).toMatchObject({ kind: "partial", filled: 0.4 });
  });
  it("fully filled is left alone", () => {
    expect(limitExpiry({ ...base, now: 5_000, executed: 1 }).kind).toBe("filled");
  });
});

describe("exit legs", () => {
  const stop = stationaryStop({ stop_loss_pct: 2 }, 100, null)!;
  it("stationary stop from % or ATR; unknown ATR refuses", () => {
    expect(stop.stopPrice).toBeCloseTo(98);
    expect(stationaryStop({ stop_mode: "atr", stop_atr_mult: 2 }, 100, 1.5)!.stopPct).toBeCloseTo(3);
    expect(stationaryStop({ stop_mode: "atr", stop_atr_mult: 2 }, 100, null)).toBeNull();
  });
  it("trailing after +1R activates at entry + one stop distance", () => {
    const t = trailPlan({ trailing_stop_pct: 2, trail_start_after_r: true }, 100, stop, null)!;
    expect(t.activation).toBeCloseTo(102);
    expect(trailActive(t, 101.9)).toBe(false);
    expect(trailActive(t, 102)).toBe(true);
    expect(trailPlan({ trailing_stop_pct: 2 }, 100, stop, null)!.activation).toBe(0);
    expect(trailPlan({ trail_mode: "atr", trail_atr_mult: 3 }, 100, stop, 1.234)!.trailPct).toBe(3.7);
  });
  it("one leg rests at Kraken: trailing once live, else maker TP, else the stop", () => {
    const t = trailPlan({ trailing_stop_pct: 2, trail_start_after_r: true }, 100, stop, null);
    expect(exitLegs({ stop, trail: t, high: 103, takeProfit: 110, takeProfitPostOnly: true }).venue).toEqual({ role: "trailing", trailPct: 2 });
    expect(exitLegs({ stop, trail: t, high: 101, takeProfit: 110, takeProfitPostOnly: true })).toEqual({ venue: { role: "take_profit", price: 110, postOnly: true }, app: [{ role: "stop", price: stop.stopPrice }] });
    expect(exitLegs({ stop, trail: t, high: 101, takeProfit: null, takeProfitPostOnly: false })).toEqual({ venue: { role: "stop", price: stop.stopPrice }, app: [] });
  });
  it("one fills, the others are cancelled; the app cancels the resting leg before selling", () => {
    expect(ocoCancels("A", [{ orderId: "A", role: "take_profit" }, { orderId: "B", role: "trailing" }])).toEqual(["B"]);
    expect(appTriggerSequence("B")).toEqual(["cancel_venue_leg", "sell"]);
    expect(appTriggerSequence(null)).toEqual(["sell"]);
  });
});

describe("exits engine: take-profit none and trailing after +1R", () => {
  const params = ruleExitParamsOf({ stop_loss_pct: 2, take_profit_pct: null, trailing_stop_pct: 2, max_hold_hours: null, trail_start_after_r: true }, null);
  const pos = { openedQty: 1, remainingQty: 1, entry: 100, stop: 98, target: null, lastBreakoutHigh: null, trimsDone: 0, openedAt: 0 };
  const candle = (h: number, l: number) => ({ t: 0, o: 100, h, l, c: (h + l) / 2, v: 1 });
  it("opening stop is the stationary stop only, with no target", () => {
    expect(ruleExitLevels(100, params)).toEqual({ stop: 98, target: null });
  });
  it("does not trail before +1R", () => {
    const a = decideRuleExit({ position: pos, candles: [candle(101.5, 99)], params, now: 1 });
    expect(a.kind).toBe("hold");
  });
  it("trails once the high reaches +1R", () => {
    const a = decideRuleExit({ position: pos, candles: [candle(104, 101)], params, now: 1 });
    expect(a).toMatchObject({ kind: "raise_stop" });
    expect(trailingLive(params, 100, 104)).toBe(true);
  });
  it("rules without the new fields store exactly what they did before", () => {
    const old = ruleExitParamsOf({ stop_loss_pct: 3.5, take_profit_pct: 3, trailing_stop_pct: 3.5, max_hold_hours: null }, null);
    expect("trail_start_after_r" in old).toBe(false);
    expect("take_profit_post_only" in old).toBe(false);
  });
});

describe("new fields stay off unless set", () => {
  it("'start trailing after +1R' is the founder-approved exception: allowed, but both stops are still required", () => {
    expect(rulesStopProblem([{ stop_loss_pct: 2, trailing_stop_pct: null, trail_mode: "atr", trail_atr_mult: 3, trail_start_after_r: true }])).toBeNull();
    expect(rulesStopProblem([{ stop_loss_pct: 2, trailing_stop_pct: null, trail_start_after_r: true }])).toContain("trailing stop");
    expect(rulesStopProblem([{ stop_loss_pct: null, trailing_stop_pct: null, trail_mode: "atr", trail_atr_mult: 3 }])).toContain("stop-loss");
  });
  it("the rule schema accepts the new optional fields and leaves them absent by default", () => {
    const r = strategyRuleSchema.parse({
      asset: "BTC", direction: "any", min_days: 0, max_days: 1, min_liquidity_usd: 0, min_volume24h_usd: 0, edge_floor_points: 6,
      max_stake_usd: 4, max_shares: 1, outcome: "auto", max_open_positions: null, daily_cap_usd: 20, slippage_points: 1, notes: "",
    });
    expect(r.entry_order_type).toBeUndefined();
    expect(entryOrderOf(r).type).toBe("market");
  });
});
