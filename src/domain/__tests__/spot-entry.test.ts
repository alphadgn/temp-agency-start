import { describe, expect, it } from "vitest";

import { strategyRuleSchema, type StrategyRule } from "@/domain/strategy";
import { evaluateSpotRule } from "@/domain/rule-check";
import { setSpotEntry } from "@/domain/stake";

const rule = (spot_entry?: "dip" | "breakout" | "both"): StrategyRule =>
  strategyRuleSchema.parse({
    asset: "BTC", direction: "any", min_days: 1, max_days: 30, min_liquidity_usd: 0, min_volume24h_usd: 0,
    edge_floor_points: 6, max_stake_usd: 6, max_shares: 200, outcome: "auto", max_open_positions: 3,
    daily_cap_usd: 150, slippage_points: 3, notes: "", spot_edge_floor_points: 1.5, stop_loss_pct: 5, trailing_stop_pct: 5,
    ...(spot_entry ? { spot_entry } : {}),
  });

// edgePoints = (mean - cost) / cost: +2 is 2% below the average, -2 is 2% above it.
const facts = (edgePoints: number) => ({
  asset: "BTC", edgePoints, calibratedPmPoints: 0, costUsd: 6, volume: 0.0001, spreadBps: 1,
  volume24hUsd: null, depthUsd: null, openPositions: 0, spentTodayCents: 0,
  symbolExposureCents: 0, bucketExposureCents: 0,
});

describe("spot entry side", () => {
  it("a rule with no entry column buys both a 2% dip and a 2% breakout", () => {
    expect(evaluateSpotRule(rule(), facts(2)).pass).toBe(true);
    const up = evaluateSpotRule(rule(), facts(-2));
    expect(up.pass).toBe(true);
    expect(up.entry).toEqual({ kind: "breakout", points: 2 });
  });

  it("both: a 1% move either way is under the 1.5% floor", () => {
    expect(evaluateSpotRule(rule("both"), facts(1)).pass).toBe(false);
    expect(evaluateSpotRule(rule("both"), facts(-1)).pass).toBe(false);
  });

  it("dip only refuses a 2% breakout", () => {
    expect(evaluateSpotRule(rule("dip"), facts(-2)).pass).toBe(false);
    expect(evaluateSpotRule(rule("dip"), facts(2)).pass).toBe(true);
  });

  it("breakout only refuses a 2% dip", () => {
    expect(evaluateSpotRule(rule("breakout"), facts(2)).pass).toBe(false);
    expect(evaluateSpotRule(rule("breakout"), facts(-2)).pass).toBe(true);
  });

  it("an unknown price never passes on either side", () => {
    expect(evaluateSpotRule(rule("both"), facts(-Infinity)).pass).toBe(false);
  });

  it("setting the entry keeps the stake, caps and stop", () => {
    const r = setSpotEntry([rule("dip")], "both");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rules[0]!.spot_entry).toBe("both");
    expect(r.rules[0]!.max_stake_usd).toBe(6);
    expect(r.rules[0]!.daily_cap_usd).toBe(150);
    expect(r.rules[0]!.stop_loss_pct).toBe(5);
  });
});
