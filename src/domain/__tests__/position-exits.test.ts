import { describe, expect, it } from "vitest";
import { positionExitPlan, ruleExitParamsOf } from "@/domain/exits";
import { rsiSellAboveOf, strategyRuleSchema } from "@/domain/strategy";

const rule = strategyRuleSchema.parse({
  asset: "ETH", direction: "any", min_days: 1, max_days: 30, min_liquidity_usd: 10000, min_volume24h_usd: 2500,
  edge_floor_points: 6, max_stake_usd: 6, max_shares: 200, outcome: "auto", max_open_positions: 3, daily_cap_usd: 150,
  slippage_points: 3, notes: "t", take_profit_pct: 3, stop_loss_pct: 5, trailing_stop_pct: 2, max_hold_hours: 48,
});

describe("rule exits carry into the position", () => {
  it("a rule with take-profit, stop-loss, trailing and max hold produces a position with all four set", () => {
    const params = ruleExitParamsOf(rule, rsiSellAboveOf(rule));
    expect(params.take_profit_pct).toBe(3);
    expect(params.stop_loss_pct).toBe(5);
    expect(params.trailing_stop_pct).toBe(2);
    expect(params.max_hold_hours).toBe(48);
  });

  it("the take-profit target is entry x 1.03 and follows the actual fill", () => {
    const plan = positionExitPlan(ruleExitParamsOf(rule, null), 2404.55);
    expect(plan.target).toBeCloseTo(2404.55 * 1.03, 6);
    // trailing 2% is tighter than the 5% stop, so it sets the opening stop
    expect(plan.stop).toBeCloseTo(2404.55 * 0.98, 6);
  });

  it("a rule with no take-profit leaves the target empty, never guessed", () => {
    const plan = positionExitPlan(ruleExitParamsOf({ ...rule, take_profit_pct: null }, null), 100);
    expect(plan.target).toBeNull();
  });
});
