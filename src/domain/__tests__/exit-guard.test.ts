import { describe, expect, it } from "vitest";

import {
  EXIT_ALERT_AFTER,
  backoffMinutes,
  floorToLot,
  mayAttempt,
  minimumOrderUsd,
  nextFailure,
  positionAlerts,
  protectiveStopOutcome,
  refGroupOf,
  sizeExitSell,
} from "../exit-guard";

const ETH = { lotDecimals: 8, orderMin: 0.001, costMin: 0.5, base: "ETH", venueName: "Kraken" } as const;

describe("exit sizing after Kraken answers 'Insufficient funds'", () => {
  it("reproduces the founder's case: the native stop already sold, nothing is left, so no sell is sent", () => {
    // Kraken BalanceEx on 2026-10-24: XETH 0.000000918, position records 0.00238515.
    const r = sizeExitSell({ ...ETH, remainingQty: 0.00238515, availableBase: 0.000000918, price: 2330 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("below_ordermin");
      expect(r.detail).toContain("under Kraken's minimum order of 0.001 ETH");
      expect(r.detail).toContain("the position records 0.00238515");
    }
  });
  it("sells min(remaining, free balance), rounded DOWN to the lot", () => {
    // A base-asset fee left 0.002381 of 0.00238515.
    const r = sizeExitSell({ ...ETH, remainingQty: 0.00238515, availableBase: 0.0023810049, price: 2330 });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.volume).toBe(0.002381); // 0.0023810049 floored to 8 places, never rounded up
      expect(r.limitedByBalance).toBe(true);
    }
    const lot5 = sizeExitSell({ ...ETH, lotDecimals: 5, remainingQty: 0.00238515, availableBase: 0.0023899, price: 2330 });
    expect(lot5.ok && lot5.volume).toBe(0.00238);
  });
  it("sells the full remaining quantity when the venue holds it", () => {
    const r = sizeExitSell({ ...ETH, remainingQty: 0.00238515, availableBase: 0.01, price: 2330 });
    expect(r.ok && r.volume).toBe(0.00238515);
    expect(r.ok && r.limitedByBalance).toBe(false);
  });
  it("uses the recorded quantity when the balance could not be read", () => {
    const r = sizeExitSell({ ...ETH, remainingQty: 0.00238515, availableBase: null, price: 2330 });
    expect(r.ok && r.volume).toBe(0.00238515);
  });
  it("says plainly when nothing is there", () => {
    const r = sizeExitSell({ ...ETH, remainingQty: 0.05520287, availableBase: 0, price: 101, base: "SOL" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("nothing_available");
  });
  it("refuses under Kraken's minimum order value (costmin)", () => {
    const r = sizeExitSell({ ...ETH, orderMin: 0, costMin: 5, remainingQty: 0.001, availableBase: 0.001, price: 2330 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("below_costmin");
  });
  it("never floors an exact lot down by float error", () => {
    expect(floorToLot(0.00238515, 8)).toBe(0.00238515);
    expect(floorToLot(0.05520287, 8)).toBe(0.05520287);
    expect(floorToLot(0.00007082, 8)).toBe(0.00007082);
  });
});

describe("native stop outcome", () => {
  it("a closed, fully executed stop is filled: record it, never sell again", () => {
    expect(protectiveStopOutcome({ status: "closed", volume: 0.00238515, volumeExecuted: 0.00238515 })).toBe("filled");
  });
  it("open, cancelled and part-filled are told apart", () => {
    expect(protectiveStopOutcome({ status: "open", volume: 1, volumeExecuted: 0 })).toBe("open");
    expect(protectiveStopOutcome({ status: "canceled", volume: 1, volumeExecuted: 0 })).toBe("cancelled");
    expect(protectiveStopOutcome({ status: "canceled", volume: 1, volumeExecuted: 0.4 })).toBe("partly_filled_then_closed");
    expect(protectiveStopOutcome(null)).toBe("unknown");
  });
  it("every order of one position shares a reference group", () => {
    const group = 123_456;
    expect(refGroupOf(group * 1000 + 900)).toBe(group);
    expect(refGroupOf(group * 1000 + 17)).toBe(group);
  });
});

describe("repeated exit failures back off and alert", () => {
  it("alerts exactly once, on the third failure in a row", () => {
    const t0 = Date.UTC(2026, 9, 24, 12, 0);
    const one = nextFailure({ failures: 0, alertedAtMs: null }, t0);
    const two = nextFailure({ failures: one.failures, alertedAtMs: null }, t0);
    const three = nextFailure({ failures: two.failures, alertedAtMs: null }, t0);
    const four = nextFailure({ failures: three.failures, alertedAtMs: t0 }, t0);
    expect([one.alert, two.alert, three.alert, four.alert]).toEqual([false, false, true, false]);
    expect(EXIT_ALERT_AFTER).toBe(3);
  });
  it("spaces retries out instead of every minute", () => {
    expect([1, 2, 3, 4, 5, 6, 50].map(backoffMinutes)).toEqual([1, 2, 5, 15, 30, 60, 60]);
    const t0 = Date.UTC(2026, 9, 24, 12, 0);
    const step = nextFailure({ failures: 3, alertedAtMs: t0 }, t0);
    expect(mayAttempt(step.retryAtMs, t0 + 60_000)).toBe(false);
    expect(mayAttempt(step.retryAtMs, t0 + 15 * 60_000)).toBe(true);
  });
  it("names the position and Kraken's error on the banner, and flags a missing stop", () => {
    const a = positionAlerts([
      { id: "p1", tempId: 25, pair: "ETH/USDC", venue: "kraken", unprotected: false, protectionError: null, exitFailures: 3, exitError: "EOrder:Insufficient funds" },
      { id: "p2", tempId: 25, pair: "SOL/USDC", venue: "kraken", unprotected: true, protectionError: "EOrder:Insufficient funds", exitFailures: 0, exitError: null },
      { id: "p3", tempId: 25, pair: "XBT/USDC", venue: "kraken", unprotected: false, protectionError: null, exitFailures: 2, exitError: "x" },
    ]);
    expect(a.map((x) => x.kind)).toEqual(["exit_failing", "unprotected"]);
    expect(a[0]!.text).toContain("ETH/USDC");
    expect(a[0]!.text).toContain("Kraken said: EOrder:Insufficient funds");
    expect(a[1]!.text).toContain("UNPROTECTED");
  });
});

describe("pre-trade minimum: ordermin, costmin and a fee buffer", () => {
  it("a $4 BTC stake is below the minimum once the buffer is added", () => {
    // 0.00005 BTC at $80,000 = $4.00 before fees: $4 is not enough.
    const min = minimumOrderUsd({ orderMin: 0.00005, costMin: 0.5, price: 80_000, usdRate: 1, feeRate: 0.004 });
    expect(min).toBe(4.42);
    expect(4 < min!).toBe(true);
  });
  it("costmin wins when it is larger than ordermin x price", () => {
    expect(minimumOrderUsd({ orderMin: 0.00001, costMin: 5, price: 100, usdRate: 1, feeRate: 0.004 })).toBe(5.52);
  });
  it("unknown when there is no price", () => {
    expect(minimumOrderUsd({ orderMin: 0.001, costMin: null, price: 0, usdRate: 1, feeRate: 0.004 })).toBeNull();
  });
});
