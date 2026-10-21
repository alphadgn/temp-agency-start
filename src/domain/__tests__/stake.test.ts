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
