import { describe, it, expect } from "vitest";
import { replaySuggestionHistory, type HistoryPair } from "../suggestion-history";
import { suggestionExitFamily, suggestionWalkForward } from "../suggestion-walk-forward";
const day = 86_400_000;
const config = { type: "spot", signal: { kind: "reentry", tf: 60, floorPoints: 1.5, meanBars: 20, rsiPeriod: 14, rsiBuyBelow: 30, spotEntry: "dip", logic: "or" }, exit: { order: "taker", cancelBars: 0, stop: { kind: "pct", pct: 3.5 }, trail: { kind: "pct", pct: 3.5 }, tpPct: 7.5 }, sweep: null };
const candle = (t: number) => ({ t, o: 100, h: 100, l: 100, c: 100, v: 1 });
const pair: HistoryPair = { pair: "XBT/USDC", minute: Array.from({ length: 32 * 1440 }, (_, i) => candle(i * 60_000)), signal: Array.from({ length: 32 * 24 }, (_, i) => candle(i * 3_600_000)), rules: { orderMin: 0.001, costMin: 1, tick: 0.01 }, costs: { stakeUsd: 10, takerFee: 0.004, makerFee: 0.0025, slippageBps: 10 } };
const base = { config, pairs: [pair], budget: 250, freezeAt: 31 * day, now: 32 * day, feeSource: "test" };
describe("exact configuration historical suggestion replay", () => {
  it("real replay reports insufficient selector coverage without manufacturing picks", async () => {
    const selection = await suggestionWalkForward({ ...base, configs: suggestionExitFamily(config) });
    expect(selection.status).toBe("waiting");
    expect(selection.configurations).toBe(4);
    expect(selection.folds).toHaveLength(0);
  });
  it("separates untouched forward data from historical windows", () => {
    const r = replaySuggestionHistory(base);
    expect(r.windows).toHaveLength(1);
    expect(r.windows[0]?.to).toBeLessThanOrEqual(base.freezeAt);
    expect(r.holdout?.from).toBe(base.freezeAt);
    expect(r.holdout?.to).toBe(base.now);
  });
  it("does not call already-observed history an untouched holdout", () => {
    expect(replaySuggestionHistory({ ...base, freezeAt: base.now }).holdout).toBeNull();
  });
  it("cash baseline is zero and buy-and-hold includes both fees and slippage", () => {
    const r = replaySuggestionHistory(base);
    expect(r.holdout?.cashNetUsd).toBe(0);
    expect(r.holdout?.buyHoldNetUsd).toBeLessThan(-2);
  });
  it("missing minute bars block rather than silently substituting candles", () => {
    expect(replaySuggestionHistory({ ...base, pairs: [{ ...pair, minute: pair.minute.filter((_, i) => i !== 50) }] }).status).toBe("blocked");
  });
  it("unknown execution settings and other signal types fail closed", () => {
    expect(replaySuggestionHistory({ ...base, config: { ...config, conditions: {} } }).status).toBe("blocked");
    expect(replaySuggestionHistory({ ...base, config: { ...config, signal: { kind: "hedge" } } }).status).toBe("blocked");
  });
  it("forming bars and unknown venue minimums block replay", () => {
    expect(replaySuggestionHistory({ ...base, now: base.now - 1 }).status).toBe("blocked");
    expect(replaySuggestionHistory({ ...base, pairs: [{ ...pair, rules: { ...pair.rules, orderMin: NaN } }] }).status).toBe("blocked");
  });
});