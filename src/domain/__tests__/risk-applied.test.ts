import { describe, expect, it } from "vitest";

import { DEFAULT_MAKER_RATE, DEFAULT_TAKER_RATE, KRAKEN_STARTER_TAKER_RATE, roundTripCostPct, takeProfitShortfall } from "../fees";
import { venueMinimumShortfall } from "../rule-check";
import { limitsInForce } from "../presets";

describe("Kraken minimum order", () => {
  it("names the pair and the dollars needed when $4 is below the minimum", () => {
    // 0.00006 BTC at $81,535 = $4.89
    expect(venueMinimumShortfall({ venueName: "Kraken", pair: "XBT/USDC", stakeUsd: 4, minOrderUsd: 0.00006 * 81535 })).toBe(
      "stake below Kraken minimum for XBT/USDC: $4.90 needed",
    );
  });
  it("passes a stake at or above the minimum", () => {
    expect(venueMinimumShortfall({ venueName: "Kraken", pair: "SOL/USDC", stakeUsd: 6, minOrderUsd: 5.22 })).toBeNull();
  });
  it("says nothing when the minimum is unknown", () => {
    expect(venueMinimumShortfall({ venueName: "Kraken", pair: "ETH/USDC", stakeUsd: 4, minOrderUsd: null })).toBeNull();
  });
});

describe("fee estimate", () => {
  it("uses Kraken's 0.80% taker and 0.40% maker for every pre-trade estimate", () => {
    expect(DEFAULT_TAKER_RATE).toBe(0.008);
    expect(DEFAULT_MAKER_RATE).toBe(0.004);
    expect(KRAKEN_STARTER_TAKER_RATE).toBe(DEFAULT_TAKER_RATE);
  });
  it("a 3% take-profit clears 0.80% x2 plus 25bp", () => {
    expect(roundTripCostPct(25)).toBeCloseTo(1.85, 6);
    expect(takeProfitShortfall(3, 25)).toBeNull();
  });
});

describe("limits in force", () => {
  const armed = { name: "Re-entry strategy", rules: [{ max_stake_usd: 4, daily_cap_usd: 12 }] };
  it("the armed rules win over a Hire-page draft", () => {
    const r = limitsInForce(armed, { stakeUsd: 25, dailyCapUsd: 100 }, "Balanced");
    expect(r.stakeUsd).toBe(4);
    expect(r.dailyCapUsd).toBe(12);
    expect(r.sentence).toContain("the armed rules win");
  });
  it("a lower draft is not shown as effective, because the desk does not read it", () => {
    const r = limitsInForce(armed, { stakeUsd: 2, dailyCapUsd: 100 }, "Balanced");
    expect(r.stakeUsd).toBe(4);
  });
  it("the strictest rule is shown when rules differ", () => {
    const r = limitsInForce({ name: "x", rules: [{ max_stake_usd: 6, daily_cap_usd: 20 }, { max_stake_usd: 4, daily_cap_usd: 12 }] }, null, "Balanced");
    expect([r.stakeUsd, r.dailyCapUsd]).toEqual([4, 12]);
  });
  it("with nothing armed the draft is what applies on hire", () => {
    expect(limitsInForce(null, { stakeUsd: 25, dailyCapUsd: 100 }, "Balanced").stakeUsd).toBe(25);
  });
});
