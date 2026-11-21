import { describe, expect, it } from "vitest";
import { qcQualification } from "@/domain/suggestion-qualification";
import type { SuggestionHistory } from "@/domain/suggestion-history";

const w = (net: number, extra: Partial<{ drawdownUsd: number; openAtEnd: number; buyHoldNetUsd: number | null; trades: number }> = {}) =>
  ({ from: 0, to: 1, trades: extra.trades ?? 30, netUsd: net, drawdownUsd: extra.drawdownUsd ?? 10, openAtEnd: extra.openAtEnd ?? 0, cashNetUsd: 0, buyHoldNetUsd: extra.buyHoldNetUsd ?? 0 });
const fold = (net: number, trials: Record<string, number>) => ({ trainFrom: 0, trainTo: 1, testTo: 2, selectedHash: "a", train: w(net), test: w(net), reasons: [], trialTrainNets: trials });
function history(nets: number[], holdout = w(40, { trades: 8 })): SuggestionHistory {
  return { version: "reentry-fixed-v1", status: "available", reasons: [], freezeAt: 0, windows: [], holdout, feeSource: "t",
    walkForward: { version: "reentry-selector-v1", status: "available", familyHash: "f", configurations: 5, trainMonths: 12, testMonths: 3, reasons: [],
      folds: nets.map((n, i) => fold(n, { a: [5, -4, 3, -2][i % 4]!, b: [-3, 4, -1, 2][i % 4]!, c: [1, -2, 2, -1][i % 4]!, d: [2, 1, -3, 1][i % 4]!, e: [-1, 3, 0, -2][i % 4]! })) } };
}

describe("QC qualification before Trade paper", () => {
  it("waits without at least 2 walk-forward folds", () => {
    expect(qcQualification(history([50]), 1000).status).toBe("waiting");
  });
  it("waits until the forward holdout has 5 closed trades", () => {
    expect(qcQualification(history([50, 60, 55], w(10, { trades: 4 })), 1000).status).toBe("waiting");
  });
  it("blocks a losing walk-forward test", () => {
    const q = qcQualification(history([50, -5, 55]), 1000);
    expect(q.pass).toBe(false);
    expect(q.reasons.join(" ")).toMatch(/lost money/);
  });
  it("blocks drawdown above 8.5% of budget", () => {
    const h = history([50, 60, 55]); h.walkForward!.folds[0]!.test = w(50, { drawdownUsd: 90 });
    expect(qcQualification(h, 1000).reasons.join(" ")).toMatch(/8.5%/);
  });
  it("blocks trailing buy-and-hold", () => {
    const h = history([50, 60, 55]); h.walkForward!.folds[1]!.test = w(60, { buyHoldNetUsd: 100 });
    expect(qcQualification(h, 1000).reasons.join(" ")).toMatch(/buy-and-hold/);
  });
  it("fails when buy-and-hold is missing and when the test only ties it", () => {
    const missing = history([50, 60, 55]);
    missing.walkForward!.folds[0]!.test = { ...w(50), buyHoldNetUsd: null };
    expect(qcQualification(missing, 1000).pass).toBe(false);
    expect(qcQualification(missing, 1000).reasons.join(" ")).toMatch(/missing/);
    const tie = history([50, 60, 55]);
    tie.walkForward!.folds[1]!.test = w(60, { buyHoldNetUsd: 60 });
    expect(qcQualification(tie, 1000).pass).toBe(false);
    expect(qcQualification(tie, 1000).reasons.join(" ")).toMatch(/buy-and-hold/);
    const holdoutTie = history([50, 60, 55], w(40, { trades: 8, buyHoldNetUsd: 40 }));
    expect(qcQualification(holdoutTie, 1000).pass).toBe(false);
  });
  it("passes consistent winners and reports a deflated Sharpe at or above 0.95", () => {
    const q = qcQualification(history([50, 52, 51, 53]), 1000);
    expect(q.pass).toBe(true);
    expect(q.dsr!).toBeGreaterThanOrEqual(0.95);
  });
  it("missing history never qualifies", () => {
    expect(qcQualification(null, 1000).pass).toBe(false);
  });
});
