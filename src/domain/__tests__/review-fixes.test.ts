import { describe, expect, it } from "vitest";

import { parseTradeVolume, takerRateFor, makerRateFor } from "@/domain/fee-tier";
import { netRewardRisk, roundTripCostPct } from "@/domain/fees";
import { minimumBannerText, minimumRefusals } from "@/domain/rule-check";
import { roundForReview, tidyNumbersInText } from "@/domain/risk-review";

// Shape from docs.kraken.com/api-reference/account-data/get-trade-volume, with the
// founder's tier as read on 2026-10-27 (taker 0.80%, maker 0.40%).
const TRADE_VOLUME = {
  currency: "ZUSD",
  volume: "35.0931",
  fees: { XXBTZUSD: { fee: "0.8000", minfee: "0.1000", maxfee: "0.8000", nextfee: "0.6000", tiervolume: "0.0000", nextvolume: "10000.0000" }, SOLUSDC: { fee: "0.8000" } },
  fees_maker: { XXBTZUSD: { fee: "0.4000" }, SOLUSDC: { fee: "0.4000" } },
};

describe("Kraken fee tier (TradeVolume)", () => {
  it("reads taker 0.80% and maker 0.40% per pair", () => {
    const t = parseTradeVolume(TRADE_VOLUME, "2026-10-27T00:00:00Z")!;
    expect(takerRateFor(t, "XXBTZUSD")).toBeCloseTo(0.008, 10);
    expect(makerRateFor(t, "SOLUSDC")).toBeCloseTo(0.004, 10);
    expect(t.volume30d).toBeCloseTo(35.0931, 4);
  });
  it("a pair the tier does not list uses the highest listed rate, never a lower guess", () => {
    const t = parseTradeVolume({ fees: { A: { fee: "0.4" }, B: { fee: "0.8" } } }, "x")!;
    expect(takerRateFor(t, "UNKNOWN")).toBeCloseTo(0.008, 10);
  });
  it("no fees means no tier (the published estimate is used and labelled)", () => {
    expect(parseTradeVolume({ fees: {} }, "x")).toBeNull();
  });
  it("explains the recorded exit fee: $0.04559 on $5.69933 is the 0.80% taker rate", () => {
    expect(0.04559 / 5.69933).toBeCloseTo(0.008, 4);
  });
});

describe("net reward:risk", () => {
  it("3% target vs 3.5% stops at 0.40% fees and 25bp slippage: +1.95% vs -4.55%", () => {
    const rr = netRewardRisk({ takeProfitPct: 3, stopLossPct: 3.5, trailingStopPct: 3.5, slippageBps: 25, feeRate: 0.004 })!;
    expect(rr.roundTripPct).toBeCloseTo(1.05, 10);
    expect(rr.netRewardPct).toBeCloseTo(1.95, 10);
    expect(rr.netRiskPct).toBeCloseTo(4.55, 10);
    expect(rr.ratio).toBeLessThan(1);
  });
  it("at the founder's 0.80% tier the same rule is +1.15% vs -5.35%", () => {
    const rr = netRewardRisk({ takeProfitPct: 3, stopLossPct: 3.5, trailingStopPct: 3.5, slippageBps: 25, feeRate: 0.008 })!;
    expect(rr.netRewardPct).toBeCloseTo(1.15, 10);
    expect(rr.netRiskPct).toBeCloseTo(5.35, 10);
  });
  it("a wide enough target is not flagged", () => {
    const rr = netRewardRisk({ takeProfitPct: 8, stopLossPct: 3.5, trailingStopPct: 3.5, slippageBps: 25, feeRate: 0.004 })!;
    expect(rr.ratio).toBeGreaterThanOrEqual(1);
  });
  it("no target or no stop: nothing to compare", () => {
    expect(netRewardRisk({ takeProfitPct: null, stopLossPct: 3.5, trailingStopPct: 3.5, slippageBps: 25, feeRate: 0.004 })).toBeNull();
    expect(netRewardRisk({ takeProfitPct: 3, stopLossPct: null, trailingStopPct: null, slippageBps: 25, feeRate: 0.004 })).toBeNull();
  });
  it("round trip uses the rate it is given", () => {
    expect(roundTripCostPct(25, 0.008)).toBeCloseTo(1.85, 10);
  });
});

describe("Kraken minimum refusals", () => {
  const details = [
    "stake below Kraken minimum for XBT/USDC: $5.29 needed",
    "stake below Kraken minimum for ETH/USDC: $5.12 needed",
    "stake below Kraken minimum for SOL/USDC: $5.61 needed",
    "stake below Kraken minimum for XBT/USDC: $5.34 needed",
  ];
  it("one entry per pair, so the refusal is written once per pair per day", () => {
    const r = minimumRefusals(details);
    expect(r.map((x) => x.pair).sort()).toEqual(["ETH/USDC", "SOL/USDC", "XBT/USDC"]);
  });
  it("banner names the $4 stake, the minimum range and BTC/ETH/SOL", () => {
    const rows = minimumRefusals(details).map((d) => ({ ...d, stakeUsd: 4 }));
    expect(minimumBannerText(rows, ["BTC", "ETH", "SOL"])).toBe("Stake $4 is below Kraken's minimum ($5.12 to $5.61) for BTC/ETH/SOL; no Kraken trades can open.");
  });
  it("no banner when the stake meets the minimum", () => {
    expect(minimumBannerText([{ pair: "XBT/USDC", neededUsd: 5.29, stakeUsd: 10 }], ["BTC"])).toBeNull();
  });
});

describe("review number formatting", () => {
  it("money to cents and other numbers to 2 decimals in text", () => {
    expect(tidyNumbersInText("cash $27.94422069242, ratio 1.5082185435669735, fee 0.8000%")).toBe("cash $27.94, ratio 1.51, fee 0.80%");
  });
  it("coin quantities under 1 keep their digits", () => {
    expect(tidyNumbersInText("size 0.00007082 BTC")).toBe("size 0.00007082 BTC");
    expect(roundForReview({ remainingQty: 0.0000708234567, equityUsd: 27.94422069242 })).toEqual({ remainingQty: 0.0000708235, equityUsd: 27.94 });
  });
  it("dates and integers are untouched", () => {
    expect(tidyNumbersInText("2026-10-26 13:35, 732 refusals")).toBe("2026-10-26 13:35, 732 refusals");
  });
});
