import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HistoryPair } from "../suggestion-history";

const harness = vi.hoisted(() => ({ testWinner: 10, censored: false, calls: [] as { target: number; from: number; to: number }[] }));
vi.mock("../suggestion-history", async (original) => {
  const actual = await original<typeof import("../suggestion-history")>();
  return { ...actual, replaySuggestionHistory: (input: { config: { exit: { tpPct: number } }; freezeAt: number; now: number }) => {
    const target = input.config.exit.tpPct;
    harness.calls.push({ target, from: input.freezeAt, to: input.now });
    const months = (input.now - input.freezeAt) / 86_400_000;
    const training = months > 300;
    return { version: "reentry-fixed-v1", status: "available", reasons: [], windows: [], freezeAt: input.freezeAt,
      holdout: { from: input.freezeAt, to: input.now, trades: 30,
        netUsd: training ? (target === 5 ? 20 : 10) : (target === harness.testWinner ? 100 : -10),
        drawdownUsd: 2, openAtEnd: harness.censored && training && target === 10 ? 1 : 0,
        cashNetUsd: 0, buyHoldNetUsd: 1 }, feeSource: "test" };
  } };
});
import { suggestionExitFamily, suggestionWalkForward } from "../suggestion-walk-forward";
import { configHash, suggestionResearchChecks } from "../suggestion-research";

const start = Date.UTC(2024, 0, 1), end = Date.UTC(2025, 6, 1);
const bar = (t: number) => ({ t, o: 100, h: 100, l: 100, c: 100, v: 1 });
const config = { type: "spot", signal: { kind: "reentry", tf: 60, floorPoints: 1.5, meanBars: 20, rsiPeriod: 14, rsiBuyBelow: 30, spotEntry: "dip", logic: "or" }, exit: { order: "taker", cancelBars: 0, stop: { kind: "pct", pct: 3.5 }, trail: { kind: "pct", pct: 3.5 }, tpPct: 5 }, sweep: null };
const other = { ...config, exit: { ...config.exit, tpPct: 10 } };
const pair: HistoryPair = { pair: "XBT/USDC", minute: [bar(start), bar(end - 60_000)],
  signal: Array.from({ length: 30 }, (_, i) => bar(start + i * 3_600_000)),
  rules: { tick: 0.01, orderMin: 0.001, costMin: 1 }, costs: { stakeUsd: 10, takerFee: 0.004, makerFee: 0.0025, slippageBps: 10 } };
const input = { configs: [config, other], pairs: [pair], budget: 250, freezeAt: end, now: end, feeSource: "test" };

describe("train-only suggestion exit selection", () => {
  beforeEach(() => { harness.calls.length = 0; harness.testWinner = 10; harness.censored = false; });
  it("selects by training, even when the other configuration wins the test", async () => {
    const result = await suggestionWalkForward(input);
    expect(result.status).toBe("available");
    expect(result.folds[0]?.selectedHash).toBe(await configHash(config));
    expect(result.folds[0]?.test?.netUsd).toBe(-10);
    expect(result.trainMonths).toBe(12);
    expect(result.testMonths).toBe(3);
  });
  it("never uses the frozen forward holdout in training or tests", async () => {
    const result = await suggestionWalkForward({ ...input, now: end + 90 * 86_400_000 });
    expect(result.folds.length).toBeGreaterThan(0);
    expect(result.folds.every((f) => f.testTo <= end)).toBe(true);
    expect(harness.calls.filter((c) => c.from < c.to).every((c) => c.to <= end)).toBe(true);
  });
  it("censored training blocks the whole declared comparison", async () => {
    harness.censored = true;
    const result = await suggestionWalkForward(input);
    expect(result.status).toBe("blocked");
    expect(result.folds[0]?.selectedHash).toBeNull();
    expect(result.folds[0]?.test).toBeNull();
  });
  it("bounded 45-day history waits without selecting a configuration", async () => {
    const result = await suggestionWalkForward({ ...input, freezeAt: start + 45 * 86_400_000, now: start + 45 * 86_400_000 });
    expect(result.status).toBe("waiting");
    expect(result.folds).toHaveLength(0);
  });
  it("unknown configuration fields and mixed entry settings fail closed", async () => {
    expect((await suggestionWalkForward({ ...input, configs: [{ ...config, ignored: 1 }] })).status).toBe("blocked");
    expect((await suggestionWalkForward({ ...input, configs: [config, { ...other, signal: { ...other.signal, floorPoints: 2 } }] })).status).toBe("blocked");
  });
  it("declares unique targets and keeps exact entries and both 3.5% stops", () => {
    const family = suggestionExitFamily(config) as typeof config[];
    expect(family.map((c) => c.exit.tpPct)).toEqual([5, 7.5, 10, null]);
    expect(family.every((c) => c.signal.floorPoints === 1.5 && c.exit.stop.pct === 3.5 && c.exit.trail.pct === 3.5 && c.sweep === null)).toBe(true);
  });
  it("duplicate trials cannot inflate the declared search", async () => {
    expect((await suggestionWalkForward({ ...input, configs: [config, config] })).status).toBe("blocked");
  });
  it("completed train-only research cannot grant live qualification", async () => {
    const walkForward = await suggestionWalkForward(input);
    const stages = suggestionResearchChecks({ config, trades: [], budget: 250, stake: 10,
      startedAt: start, now: end, pLoss90: null,
      history: { version: "reentry-fixed-v1", status: "available", freezeAt: end, windows: [], holdout: null, feeSource: "test", reasons: [], walkForward } });
    expect(stages[2]?.status).toBe("waiting");
  });
});