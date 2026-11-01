import { describe, expect, it } from "vitest";

import { ACCOUNT_LOSS_LIMIT_SHARE, lossesToReach, riskReport, stopRuleProblem, worstLossPerTradeUsd, type RiskFacts, type RiskSettings } from "../risk-management";

const founder: RiskSettings = {
  stakeUsd: 6,
  stopLossPct: 3.5,
  trailingStopPct: 3.5,
  trailMode: "pct",
  trailAtrMult: null,
  trailStartAfterR: false,
  takeProfitPct: 3,
  slippageBps: 25,
  maxOpenPositions: 3,
  dailyCapUsd: 12,
  minAccountBalanceUsd: null,
  entryMaker: false,
};
const facts: RiskFacts = {
  equityUsd: 100,
  takerRate: 0.004,
  makerRate: 0.0025,
  feeSource: "kraken_tier",
  assets: [
    { asset: "BTC", priceUsd: 80_000, atrUsd: 800, minOrderUsd: 5.19 },
    { asset: "ETH", priceUsd: 2_500, atrUsd: 40, minOrderUsd: 5.02 },
  ],
};

describe("risk management", () => {
  it("worst loss per trade = stop distance + exit slippage + both fees", () => {
    // 6 * 0.035 = 0.21; at stop 5.79 * 0.0025 = 0.0145; entry fee 0.024; exit 5.7755 * 0.004 = 0.0231
    expect(worstLossPerTradeUsd({ stakeUsd: 6, stopPct: 3.5, slippageBps: 25, entryRate: 0.004, exitRate: 0.004 })).toBe(0.27);
  });
  it("with no stop the whole stake plus the entry fee is at risk", () => {
    expect(worstLossPerTradeUsd({ stakeUsd: 6, stopPct: null, slippageBps: 25, entryRate: 0.004, exitRate: 0.004 })).toBe(6.02);
  });
  it("the account-loss limit is 8.5% of equity", () => {
    expect(ACCOUNT_LOSS_LIMIT_SHARE).toBe(0.085);
    expect(riskReport(founder, facts).accountLossLimitUsd).toBe(8.5);
  });
  it("total at risk is max open positions x worst loss", () => {
    const r = riskReport(founder, facts);
    expect(r.maxOpen).toBe(3);
    expect(r.totalAtRiskUsd).toBe(0.81);
    expect(r.totalCapitalUsd).toBe(18);
  });
  it("blank max open uses the risk budget: (equity - floor) / worst", () => {
    // floor default = max($10, 30% of $100) = $30; room $70 / $0.27 = 259
    const r = riskReport({ ...founder, maxOpenPositions: null }, facts);
    expect(r.floorUsd).toBe(30);
    expect(r.maxOpenSource).toBe("risk_budget");
    expect(r.maxOpen).toBe(259);
  });
  it("consecutive losses to the floor", () => {
    expect(lossesToReach(70, 0.27)).toBe(260);
    expect(riskReport(founder, facts).lossesToFloor).toBe(260);
    expect(lossesToReach(0, 1)).toBe(0);
  });
  it("fees per round trip at the holder's tier; maker entry when post-only", () => {
    expect(riskReport(founder, facts).feesRoundTripUsd).toBe(0.05);
    expect(riskReport({ ...founder, entryMaker: true }, facts).entryRate).toBe(0.0025);
  });
  it("reward:risk is the take-profit net of fees over the worst loss", () => {
    const r = riskReport(founder, facts);
    // 0.18 - 0.024 - 6.18*0.004 = 0.1313 -> 0.13; 0.13 / 0.27
    expect(r.takeProfit.netUsd).toBe(0.13);
    expect(r.rewardRisk).toBe(0.48);
  });
  it("ATR trailing distance in $ at today's ATR, starting after +1R", () => {
    const r = riskReport({ ...founder, trailMode: "atr", trailAtrMult: 3, trailingStopPct: null, trailStartAfterR: true, stopLossPct: 2 }, facts);
    const btc = r.assets.find((a) => a.asset === "BTC")!;
    expect(btc.trailPct).toBe(3); // 3 x 800 / 80000
    expect(btc.trailUsd).toBe(0.18);
    expect(btc.oneRPriceUsd).toBe(81_600);
    expect(r.trailing.oneRUsd).toBe(0.12);
  });
  it("a stake below Kraken's minimum cannot be saved", () => {
    const r = riskReport({ ...founder, stakeUsd: 5, dailyCapUsd: 12 }, facts);
    expect(r.problems.some((p) => p.startsWith("BTC: Kraken's minimum is $5.19"))).toBe(true);
    expect(riskReport(founder, facts).problems).toEqual([]);
  });
  it("an unread minimum blocks the save (fails closed)", () => {
    const r = riskReport(founder, { ...facts, assets: [{ asset: "SOL", priceUsd: 100, atrUsd: 2, minOrderUsd: null }] });
    expect(r.problems.join(" ")).toContain("could not be read");
  });
  it("both a stop-loss and a trailing stop are required", () => {
    expect(stopRuleProblem({ stopLossPct: 3.5, trailingStopPct: null, trailMode: "pct", trailAtrMult: null })).toContain("trailing stop is required");
    expect(stopRuleProblem({ stopLossPct: null, trailingStopPct: 3.5, trailMode: "pct", trailAtrMult: null })).toContain("stop-loss is required");
    expect(stopRuleProblem({ stopLossPct: 2, trailingStopPct: null, trailMode: "atr", trailAtrMult: 3 })).toBeNull();
  });
  it("a stake above the daily cap cannot be saved", () => {
    expect(riskReport({ ...founder, stakeUsd: 13 }, facts).problems.join(" ")).toContain("daily cap");
  });
  it("unknown equity shows unknown, never 0", () => {
    const r = riskReport(founder, { ...facts, equityUsd: null });
    expect(r.worstLossShareOfAccount).toBeNull();
    expect(r.accountLossLimitUsd).toBeNull();
    expect(r.lossesToFloor).toBeNull();
  });
});
