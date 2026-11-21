import { describe, expect, it } from "vitest";
import { armCashBlock, entryQualityBlock, strategyFamilyOf, trend4hFromBars, type EntryQualityInput, type HeldLot } from "@/domain/entry-quality";
import { comparePaperStopPlans, paperVariantById } from "@/domain/paper-tournament";
import { nextFlagStatus } from "@/domain/flag-log";

const base = (over: Partial<EntryQualityInput> = {}): EntryQualityInput => ({
  holderId: "holder-a",
  family: "hedge",
  asset: "XBT/USDC",
  direction: "long",
  longOnly: true,
  trend4h: "up",
  held: [],
  stakeUsd: 10,
  maxSymbolExposureUsd: 25,
  availableCashUsd: 100,
  ...over,
});
const lot = (over: Partial<HeldLot> = {}): HeldLot => ({
  holderId: "holder-a",
  family: "hedge",
  asset: "BTC",
  direction: "long",
  exposureUsd: 10,
  ...over,
});

describe("duplicate and per-coin cap", () => {
  it("treats Hedge Point names as one family", () => {
    expect(strategyFamilyOf("Hedge Point4 (hedge)")).toBe("hedge");
    expect(strategyFamilyOf("hedge_point")).toBe("hedge");
    expect(strategyFamilyOf("Perfect Pullback")).toBe("pullback");
    expect(strategyFamilyOf("Re-entry strategy")).toBe("reentry");
  });
  it("blocks the same holder or the same family from a second long in that coin", () => {
    expect(entryQualityBlock(base({ held: [lot({ family: "reentry" })] }))).toMatch(/already open/);
    expect(entryQualityBlock(base({ holderId: "holder-b", held: [lot()] }))).toMatch(/already open/);
    expect(entryQualityBlock(base({ holderId: "holder-b", family: "reentry", held: [lot()] }))).toBeNull();
  });
  it("does not treat the opposite direction as a duplicate", () => {
    expect(entryQualityBlock(base({ held: [lot({ direction: "short", exposureUsd: 10 })] }))).toBeNull();
  });
  it("blocks when this stake would pass the per-coin cap", () => {
    const reason = entryQualityBlock(base({ held: [lot({ direction: "short", exposureUsd: 20 })], stakeUsd: 10 }));
    expect(reason).toMatch(/per-coin cap/);
    expect(reason).toMatch(/\$30\.00/);
  });
  it("does not resize a stake that fits", () => {
    expect(entryQualityBlock(base({ stakeUsd: 10, maxSymbolExposureUsd: 25 }))).toBeNull();
  });
});

describe("4-hour trend", () => {
  it("blocks a new long on a long-only setup when the 4h trend is down", () => {
    expect(entryQualityBlock(base({ trend4h: "down" }))).toMatch(/4-hour trend is down/);
    expect(entryQualityBlock(base({ trend4h: "up" }))).toBeNull();
    expect(entryQualityBlock(base({ trend4h: "flat" }))).toBeNull();
  });
  it("leaves paper shorts on today's rules", () => {
    expect(entryQualityBlock(base({ direction: "short", longOnly: false, trend4h: "down", family: "short" }))).toBeNull();
  });
  it("reads down from the existing EMA20/EMA50 assessment", () => {
    const bars = Array.from({ length: 80 }, (_, i) => {
      const c = 100 - i * 0.5;
      return { h: c + 0.1, l: c - 0.1, c, v: 10 };
    });
    expect(trend4hFromBars(bars)).toBe("down");
  });
});

describe("stake versus available cash", () => {
  it("blocks a stake above available cash and says so", () => {
    expect(entryQualityBlock(base({ stakeUsd: 50, availableCashUsd: 27.98 }))).toBe(
      "Stake $50.00 is more than available cash $27.98.",
    );
    expect(entryQualityBlock(base({ stakeUsd: 6, availableCashUsd: 27.98 }))).toBeNull();
  });
  it("fails closed when a live entry has no cash read", () => {
    expect(entryQualityBlock(base({ availableCashUsd: null, cashRequired: true }))).toMatch(/could not be read/);
    expect(entryQualityBlock(base({ availableCashUsd: null }))).toBeNull();
  });
  it("refuses to arm when cash is unknown or too small", () => {
    expect(armCashBlock(50, 27.98)).toMatch(/cannot arm/);
    expect(armCashBlock(50, null)).toMatch(/could not be read/);
    expect(armCashBlock(6, 27.98)).toBeNull();
  });
});

describe("paper stop and target variants", () => {
  it("keeps today's −4% stop beside the other paper variants", () => {
    const plans = comparePaperStopPlans({ order: "taker", cancelBars: 0 }, 100, 2, 0.01);
    const today = plans.find((p) => p.id === "stop4-tp10");
    expect(today?.plan?.fixedStop).toBeCloseTo(96, 6);
    expect(today?.plan?.target).toBeCloseTo(110, 6);
    expect(paperVariantById("stop4-tp7_5")?.tpPct).toBe(7.5);
    expect(paperVariantById("nope")).toBeNull();
    expect(plans.find((p) => p.id === "atr2-tp10")?.plan).not.toBeNull();
  });
});

describe("flag status", () => {
  it("retires on the second failed re-check and ignores a skip", () => {
    expect(nextFlagStatus("revised", 0, "failed_recheck")).toEqual({ status: "failed_recheck", recheckFails: 1 });
    expect(nextFlagStatus("revised", 1, "failed_recheck")).toEqual({ status: "retired", recheckFails: 2 });
    expect(nextFlagStatus("open", 0, "passed")).toBeNull();
  });
});
