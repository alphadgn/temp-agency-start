import { describe, expect, it } from "vitest";

import { sizeSpotOrder, type PairSpec } from "@/domain/kraken";
import { sizeRobinhoodOrder, type RhTradingPair } from "@/domain/robinhood";
import { kalshiEventRules, krakenSpotRules, robinhoodSpotRules, sizeVenueOrder, unavailableRules } from "@/domain/venue-rules";

// Kraken XBT/USDC as AssetPairs reported it on 2026-10-24: lot 8, price 2 decimals, ordermin 0.00006, costmin 0.5, no fee schedule.
const xbtUsdc: PairSpec = { krakenName: "XBTUSDC", canonicalId: "XBT/USDC", pairDecimals: 2, lotDecimals: 8, orderMin: 0.00006, tickSize: 0.01, costMin: 0.5, quote: "USDC", base: "XBT", takerFeePct: null, makerFeePct: null, leverageBuyMax: 10 };
const rhBtc: RhTradingPair = { symbol: "BTC-USD", status: "tradable", minOrderSize: 0.000001, maxOrderSize: 20, assetIncrement: 0.00000001, quoteIncrement: 0.01 };

describe("venue rules: one sizing function for every venue", () => {
  it("Kraken sizes exactly as Kraken's own rounding does", () => {
    const r = krakenSpotRules(xbtUsdc, 0);
    const a = sizeVenueOrder(r, { stakeUsd: 6, price: 84715.733, side: "buy", spec: xbtUsdc, feeRateEstimate: 0.004 });
    const b = sizeSpotOrder({ stakeQuote: 6, price: 84715.733, side: "buy", spec: xbtUsdc });
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) {
      expect(a.qty).toBe(b.volume);
      expect(a.limitPrice).toBe(b.limitPrice);
      expect(a.limitPrice).toBe(84715.74); // a buy limit rounds up to the 0.01 tick
      expect(a.feeUsd).toBeCloseTo(a.costUsd * 0.004, 10); // no AssetPairs fee: the agreed 0.40% estimate
    }
  });

  it("Kraken refuses an order under ordermin", () => {
    const a = sizeVenueOrder(krakenSpotRules(xbtUsdc, 0), { stakeUsd: 4, price: 84715.74, side: "buy", spec: xbtUsdc });
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.reason).toMatch(/minimum order on XBT\/USDC is 0.00006/);
  });

  it("Kraken refuses an order under costmin", () => {
    const cheap: PairSpec = { ...xbtUsdc, orderMin: 0.000001, costMin: 5 };
    const a = sizeVenueOrder(krakenSpotRules(cheap, 0), { stakeUsd: 4, price: 100, side: "buy", spec: cheap });
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.reason).toMatch(/minimum order value on XBT\/USDC is 5/);
  });

  it("Kraken uses the AssetPairs taker fee when it lists one", () => {
    const withFee: PairSpec = { ...xbtUsdc, takerFeePct: 0.4 };
    const a = sizeVenueOrder(krakenSpotRules(withFee, 0), { stakeUsd: 10, price: 100, side: "buy", spec: withFee, feeRateEstimate: 0.01 });
    expect(a.ok && a.feeUsd).toBeCloseTo(0.04, 10);
  });

  it("Robinhood sizes exactly as its own increments do, with no separate fee", () => {
    const a = sizeVenueOrder(robinhoodSpotRules(rhBtc, 0), { stakeUsd: 6, price: 84715.733, side: "buy", pair: rhBtc });
    const b = sizeRobinhoodOrder({ stakeUsd: 6, ask: 84715.733, pair: rhBtc });
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) {
      expect(a.qty).toBe(b.quantity);
      expect(a.limitPrice).toBe(b.limitPrice);
      expect(a.feeUsd).toBe(0);
    }
  });

  it("Kalshi buys whole contracts and keeps price plus fee inside the stake", () => {
    const r = kalshiEventRules({ series: "KXBTCD", feeType: "quadratic", feeMultiplier: 1, priceStep: 0.01, readAtMs: 0 });
    const a = sizeVenueOrder(r, { stakeUsd: 6, price: 0.48, side: "buy" });
    expect(a.ok).toBe(true);
    if (a.ok) {
      // 12 contracts at 0.48 = 5.76; fee 0.07 x 12 x 0.48 x 0.52 = 0.209664 -> 0.2097; 5.9697 <= 6
      expect(a.qty).toBe(12);
      expect(a.feeUsd).toBeCloseTo(0.2097, 6);
      expect(a.costUsd + a.feeUsd!).toBeLessThanOrEqual(6);
    }
  });

  it("the same stake sizes differently, and correctly, on each venue", () => {
    const k = sizeVenueOrder(krakenSpotRules(xbtUsdc, 0), { stakeUsd: 6, price: 84715.74, side: "buy", spec: xbtUsdc });
    const h = sizeVenueOrder(robinhoodSpotRules(rhBtc, 0), { stakeUsd: 6, price: 84715.74, side: "buy", pair: rhBtc });
    expect(k.ok && h.ok).toBe(true);
    if (k.ok && h.ok) {
      expect(k.qty).toBe(0.00007082);
      expect(h.qty).toBe(0.00007082);
    }
  });

  it("a venue that is not connected sizes nothing and says why", () => {
    const a = sizeVenueOrder(unavailableRules("robinhood", "spot", "BTC-USD", "not available, not connected", "x"), { stakeUsd: 6, price: 1, side: "buy", pair: rhBtc });
    expect(a).toEqual({ ok: false, reason: "not available, not connected" });
  });

  it("states the Kalshi fee formula with the series multiplier", () => {
    expect(kalshiEventRules({ series: "KXETHD", feeType: "quadratic", feeMultiplier: 1, priceStep: 0.01, readAtMs: 0 }).feeFormula).toMatch(/0\.07 x C x P x \(1 - P\)/);
    expect(kalshiEventRules({ series: "X", feeType: "quadratic", feeMultiplier: 0.5, priceStep: 0.01, readAtMs: 0 }).feeFormula).toMatch(/0\.5 x 0\.07/);
  });
});

describe("published fees and Kalshi rounding", () => {
  it("Robinhood shows its published fee text and sources even when not connected; no rate is invented", async () => {
    const { unavailableRules, ROBINHOOD_PUBLISHED_FEES } = await import("@/domain/venue-rules");
    const r = unavailableRules("robinhood", "spot", "BTC-USD", "not available, not connected", "x");
    expect(r.feeFormula).toContain("$0.95 per $100");
    expect(r.feeSources).toEqual(ROBINHOOD_PUBLISHED_FEES.sources);
    expect(r.takerFeePct).toBeNull();
  });
  it("Kalshi limit prices land exactly on the tick", async () => {
    const { kalshiEventRules, sizeVenueOrder } = await import("@/domain/venue-rules");
    const rules = kalshiEventRules({ series: "KXETHD", feeType: "quadratic", feeMultiplier: 1, priceStep: 0.01, readAtMs: 0 });
    const z = sizeVenueOrder(rules, { stakeUsd: 4, price: 0.47, side: "buy" });
    expect(z.ok && z.limitPrice).toBe(0.47);
    expect(z.ok && z.qty).toBe(8);
  });
});
