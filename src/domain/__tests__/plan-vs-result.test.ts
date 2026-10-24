import { describe, expect, it } from "vitest";
import { firstCrossings, planVerdict } from "@/domain/plan-vs-result";

const MIN = 60_000;
const T0 = Date.parse("2026-10-22T15:00:00Z");

describe("firstCrossings", () => {
  it("finds the first 1m candle whose low reached a long's stop", () => {
    const candles = [
      { t: T0, h: 2400, l: 2395 },
      { t: T0 + 12 * MIN, h: 2391, l: 2389.5 },
      { t: T0 + 13 * MIN, h: 2385, l: 2370 },
    ];
    const c = firstCrossings({ side: "long", stop: 2389.78, target: 2591, candles, fromMs: T0, toMs: T0 + 60 * MIN, intervalMs: MIN });
    expect(c.stopHitAtMs).toBe(T0 + 12 * MIN);
    expect(c.targetHitAtMs).toBeNull();
  });

  it("mirrors the levels for a paper short", () => {
    const candles = [
      { t: T0, h: 101, l: 99 },
      { t: T0 + MIN, h: 101, l: 96.9 },
    ];
    const c = firstCrossings({ side: "short", stop: 105, target: 97, candles, fromMs: T0, toMs: T0 + 5 * MIN, intervalMs: MIN });
    expect(c.targetHitAtMs).toBe(T0 + MIN);
    expect(c.stopHitAtMs).toBeNull();
  });
});

describe("planVerdict", () => {
  const base = { side: "long" as const, stop: 2389.78, target: 2591, venueName: "Kraken", lastNote: null };

  it("a native stop that sold on time but was recorded days later reads 'sold at the stop (recorded late by the app)'", () => {
    const stopAt = T0 + 12 * MIN;
    const v = planVerdict({
      ...base,
      status: "closed",
      closeReason: "stop",
      exitAtMs: stopAt + 23_000,
      exitPrice: 2389.62,
      recordedAtMs: stopAt + 2 * 24 * 60 * MIN,
      crossings: { stopHitAtMs: stopAt, targetHitAtMs: null },
    });
    expect(v.verdict).toBe("Stop hit, sold at the stop (recorded late by the app)");
    expect(v.followed).toBe(true);
    expect(v.slippagePct).toBeCloseTo(((2389.62 - 2389.78) / 2389.78) * 100, 6);
  });

  it("an open trade past its stop reads 'Stop hit, not executed' with the logged reason", () => {
    const v = planVerdict({
      ...base,
      status: "open",
      closeReason: null,
      exitAtMs: null,
      exitPrice: null,
      recordedAtMs: null,
      lastNote: "exit refused by Kraken: Insufficient funds",
      crossings: { stopHitAtMs: T0, targetHitAtMs: null },
    });
    expect(v.verdict).toBe("Stop hit, not executed");
    expect(v.followed).toBe(false);
    expect(v.reason).toBe("exit refused by Kraken: Insufficient funds");
  });

  it("a sale more than 5 minutes after the stop is marked late and not followed", () => {
    const v = planVerdict({
      ...base,
      status: "closed",
      closeReason: "stop",
      exitAtMs: T0 + 20 * MIN,
      exitPrice: 2370,
      recordedAtMs: null,
      crossings: { stopHitAtMs: T0, targetHitAtMs: null },
    });
    expect(v.verdict).toBe("Stop hit, sold late");
    expect(v.followed).toBe(false);
  });

  it("a paper short covered at its target", () => {
    const v = planVerdict({
      side: "short",
      stop: 105,
      target: 97,
      venueName: "Kraken",
      lastNote: null,
      status: "closed",
      closeReason: "take_profit",
      exitAtMs: T0 + MIN,
      exitPrice: 97,
      recordedAtMs: null,
      crossings: { stopHitAtMs: null, targetHitAtMs: T0 + MIN },
    });
    expect(v.verdict).toBe("Target hit, covered at the target");
    expect(v.slippagePct).toBe(0);
  });
});
