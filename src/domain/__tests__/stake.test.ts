import { describe, expect, it } from "vitest";

import { strategyRuleSchema } from "@/domain/strategy";
import { setPerTradeStake } from "@/domain/stake";

const rule = (asset: string, daily: number) =>
  strategyRuleSchema.parse({
    asset, direction: "any", min_days: 1, max_days: 30, min_liquidity_usd: 0, min_volume24h_usd: 0,
    edge_floor_points: 6, max_stake_usd: 50, max_shares: 200, outcome: "auto", max_open_positions: 3,
    daily_cap_usd: daily, slippage_points: 3, notes: "", stop_loss_pct: 5,
  });

describe("per-trade amount", () => {
  it("sets $6 on every rule and keeps the daily cap and stop", () => {
    const r = setPerTradeStake([rule("BTC", 150), rule("ETH", 150)], 6);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rules.map((x) => x.max_stake_usd)).toEqual([6, 6]);
    expect(r.rules.map((x) => x.daily_cap_usd)).toEqual([150, 150]);
    expect(r.rules[0]!.stop_loss_pct).toBe(5);
  });

  it("refuses an amount above the daily cap", () => {
    expect(setPerTradeStake([rule("BTC", 150)], 151).ok).toBe(false);
  });

  it("refuses zero and negative amounts", () => {
    expect(setPerTradeStake([rule("BTC", 150)], 0).ok).toBe(false);
    expect(setPerTradeStake([rule("BTC", 150)], -5).ok).toBe(false);
  });
});

import { setRuleNumbers } from "@/domain/stake";
import { presetRules as presetRulesForNumbers } from "@/domain/presets";

describe("editing a strategy's numbers", () => {
  const numbers = { spot_edge_floor_points: 1.5, stop_loss_pct: 5, take_profit_pct: 3, trailing_stop_pct: 0, max_stake_usd: 6, max_open_positions: 3, daily_cap_usd: 150 };
  it("sets every rule and switches a 0 exit off", () => {
    const r = setRuleNumbers(presetRulesForNumbers("balanced"), numbers);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const rule of r.rules) {
      expect([rule.spot_edge_floor_points, rule.stop_loss_pct, rule.take_profit_pct, rule.trailing_stop_pct, rule.max_stake_usd, rule.max_open_positions, rule.daily_cap_usd]).toEqual([1.5, 5, 3, null, 6, 3, 150]);
    }
  });
  it("refuses a stake above the daily cap and a stop the schema refuses", () => {
    expect(setRuleNumbers(presetRulesForNumbers("balanced"), { ...numbers, max_stake_usd: 200 }).ok).toBe(false);
    expect(setRuleNumbers(presetRulesForNumbers("balanced"), { ...numbers, stop_loss_pct: 80 }).ok).toBe(false);
  });
});
