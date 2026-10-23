import { describe, expect, it } from "vitest";

import { floorUsdOf, riskBudgetCheck, stakeThatFitsBudgetUsd, worstCaseUsd } from "@/domain/risk-budget";
import { evaluateSpotRule } from "@/domain/rule-check";
import { capBreach } from "@/domain/desk-run";
import { strategyRuleSchema, type StrategyRule } from "@/domain/strategy";

describe("minimum account balance", () => {
  it("defaults to $10 or 30% of equity, whichever is higher", () => {
    expect(floorUsdOf(null, 20)).toBe(10);
    expect(floorUsdOf(null, 100)).toBe(30);
  });
  it("uses the holder's number and never goes below $0", () => {
    expect(floorUsdOf(5, 100)).toBe(5);
    expect(floorUsdOf(-3, 100)).toBe(0);
  });
});

describe("worst case of one position", () => {
  it("spot with a stop: stop distance times size plus both fees", () => {
    // 0.002 ETH at $2,000, stop $1,900, 0.4% a side: 0.2 + 0.004*(4 + 3.8) = 0.2312
    expect(worstCaseUsd({ qty: 0.002, entry: 2000, stop: 1900, feeRate: 0.004 })).toBe(0.23);
  });
  it("spot with no stop: the whole cost plus the entry fee, never negative beyond that", () => {
    expect(worstCaseUsd({ qty: 0.002, entry: 2000, stop: null, feeRate: 0.004 })).toBe(4.02);
  });
  it("perps: liquidation distance wins when it is worse than the stop", () => {
    const stopOnly = worstCaseUsd({ qty: 1, entry: 100, stop: 95, feeRate: 0 });
    const withLiq = worstCaseUsd({ qty: 1, entry: 100, stop: 95, feeRate: 0, liquidation: 90 });
    expect(stopOnly).toBe(5);
    expect(withLiq).toBe(10);
  });
});

describe("risk budget check", () => {
  const base = { equityUsd: 60, freeCashUsd: 30, floorSettingUsd: null, openWorstUsd: 2 };
  it("allows a trade that keeps equity at or above the floor", () => {
    const r = riskBudgetCheck(base, { costUsd: 4, worstUsd: 0.25 });
    expect(r.ok).toBe(true);
    expect(r.floorUsd).toBe(18);
    expect(r.budgetUsd).toBe(42);
    expect(r.text).toContain("risk budget: $2.25 used of $42.00 (equity $60.00 − floor $18.00)");
  });
  it("refuses when the summed worst cases would breach the floor", () => {
    const r = riskBudgetCheck({ ...base, floorSettingUsd: 57 }, { costUsd: 4, worstUsd: 1.5 });
    expect(r.ok).toBe(false);
  });
  it("refuses when free cash does not cover the stake", () => {
    const r = riskBudgetCheck({ ...base, freeCashUsd: 3 }, { costUsd: 4, worstUsd: 0.25 });
    expect(r.ok).toBe(false);
    expect(r.cashOk).toBe(false);
  });
  it("fails closed when equity is unknown", () => {
    expect(riskBudgetCheck({ ...base, equityUsd: null }, { costUsd: 4, worstUsd: 0.25 }).ok).toBe(false);
  });
  it("the stake that fits shrinks with a wider stop", () => {
    expect(stakeThatFitsBudgetUsd({ leftUsd: 1, stopPct: 5, feeRate: 0.004 })).toBeGreaterThan(stakeThatFitsBudgetUsd({ leftUsd: 1, stopPct: 10, feeRate: 0.004 }));
  });
});

const rule = (over: Partial<StrategyRule> = {}): StrategyRule =>
  strategyRuleSchema.parse({
    asset: "ETH", direction: "any", min_days: 0, max_days: 0, min_liquidity_usd: 0, min_volume24h_usd: 0,
    edge_floor_points: 0, max_stake_usd: 4, max_shares: 1000, outcome: "auto", max_open_positions: null,
    daily_cap_usd: 12, slippage_points: 0, notes: "", spot_edge_floor_points: 1, stop_loss_pct: 5, ...over,
  });

const facts = {
  asset: "ETH/USDC", edgePoints: 3, calibratedPmPoints: 0, costUsd: 4, volume: 0.002, spreadBps: 5,
  volume24hUsd: 1e9, depthUsd: 1e6, openPositions: 7, spentTodayCents: 0, symbolExposureCents: 0, bucketExposureCents: 0,
};

describe("open positions are limited by the account, not a fixed 3", () => {
  it("a blank max_open_positions means no fixed limit", () => {
    expect(capBreach({ rule: rule(), costCents: 400, openPositions: 7, spentTodayCents: 0 })).toBeNull();
    const ev = evaluateSpotRule(rule(), facts);
    expect(ev.checks.find((c) => c.field === "max_open_positions")?.pass).toBe(true);
  });
  it("a set max_open_positions still applies as an extra limit", () => {
    const ev = evaluateSpotRule(rule({ max_open_positions: 3 }), facts);
    expect(ev.checks.find((c) => c.field === "max_open_positions")?.pass).toBe(false);
  });
  it("live: the risk budget refuses an entry that would breach the minimum balance", () => {
    const risk = { equityUsd: 20, freeCashUsd: 15, openWorstUsd: 9.9, stopPrice: 1900, feeRate: 0.004 };
    const ev = evaluateSpotRule(rule(), { ...facts, risk });
    expect(ev.checks.find((c) => c.field === "risk_budget")?.pass).toBe(false);
    const ok = evaluateSpotRule(rule(), { ...facts, risk: { ...risk, openWorstUsd: 1 } });
    expect(ok.checks.find((c) => c.field === "risk_budget")?.pass).toBe(true);
  });
  it("the holder's minimum account balance changes the result", () => {
    const risk = { equityUsd: 20, freeCashUsd: 15, openWorstUsd: 1, stopPrice: 1900, feeRate: 0.004 };
    expect(evaluateSpotRule(rule({ min_account_balance_usd: 19 }), { ...facts, risk }).checks.find((c) => c.field === "risk_budget")?.pass).toBe(false);
    expect(evaluateSpotRule(rule({ min_account_balance_usd: 0 }), { ...facts, risk }).checks.find((c) => c.field === "risk_budget")?.pass).toBe(true);
  });
  it("paper has no account balance: the risk budget is n/a", () => {
    expect(evaluateSpotRule(rule(), facts).checks.find((c) => c.field === "risk_budget")?.pass).toBeNull();
  });
});
