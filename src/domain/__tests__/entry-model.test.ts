import { describe, expect, it } from "vitest";
import { auc, calibration, entryScoreDecision, fitLogistic, pickThreshold, predict } from "@/domain/entry-model";
import { featuresAt, indicators, lastClosed, type FBar } from "@/domain/entry-features";

describe("entry model maths", () => {
  it("learns a clear signal and ignores noise", () => {
    const rows: number[][] = [], y: number[] = [];
    for (let i = 0; i < 400; i++) { const x = (i % 20) - 10; rows.push([x, (i * 7919) % 13]); y.push(x > 0 ? 1 : 0); }
    const m = fitLogistic(["signal", "noise"], rows, y, 1);
    expect(predict(m, [8, 3])).toBeGreaterThan(0.9);
    expect(predict(m, [-8, 3])).toBeLessThan(0.1);
    expect(Math.abs(m.weights[2]!)).toBeLessThan(Math.abs(m.weights[1]!));
  });
  it("AUC: 1 for a perfect ranking, 0.5 for ties, null with one class", () => {
    expect(auc([0.1, 0.2, 0.8, 0.9], [0, 0, 1, 1])).toBe(1);
    expect(auc([0.5, 0.5], [0, 1])).toBe(0.5);
    expect(auc([0.3, 0.4], [1, 1])).toBeNull();
  });
  it("calibration bins cover every sample", () => {
    expect(calibration([0.1, 0.2, 0.3, 0.4], [0, 0, 1, 1], 2).reduce((a, b) => a + b.n, 0)).toBe(4);
  });
  it("the threshold comes from training P&L only and needs enough trades", () => {
    const scores = Array.from({ length: 100 }, (_, i) => i / 100);
    const pnl = scores.map((s) => (s >= 0.6 ? 1 : -1));
    expect(pickThreshold(scores, pnl, 20)?.threshold).toBeCloseTo(0.6, 5);
    expect(pickThreshold(scores, pnl, 1000)).toBeNull();
  });
});

describe("enforced only after the model passes the gate", () => {
  it("shadow while the model fails the gate, whatever the threshold", () => {
    expect(entryScoreDecision({ score: 0.1, threshold: 0.6, modelPasses: false })).toMatchObject({ allow: true, enforced: false });
  });
  it("blocks below the threshold once the model passes", () => {
    expect(entryScoreDecision({ score: 0.5, threshold: 0.6, modelPasses: true })).toMatchObject({ allow: false, enforced: true });
    expect(entryScoreDecision({ score: 0.7, threshold: 0.6, modelPasses: true })).toMatchObject({ allow: true, enforced: true });
  });
  it("no score or no threshold never blocks", () => {
    expect(entryScoreDecision({ score: null, threshold: 0.6, modelPasses: true }).allow).toBe(true);
    expect(entryScoreDecision({ score: 0.1, threshold: null, modelPasses: true }).allow).toBe(true);
  });
});

describe("features never use the future", () => {
  const H = 3_600_000;
  const bars: FBar[] = Array.from({ length: 300 }, (_, i) => ({ t: i * H, o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i, v: 1 }));
  const s = indicators(bars, H);
  it("a bar still open at the decision is not read", () => {
    expect(lastClosed(s, 10 * H)).toBe(9);
    expect(lastClosed(s, 10 * H - 1)).toBe(8);
  });
  it("changing a bar after the decision does not change the features", () => {
    const t = 250 * H;
    const a = featuresAt({ t, h1: s, h4: s, d1: s, btc1h: s });
    const later = bars.map((b, i) => (i >= 250 ? { ...b, c: b.c * 3, h: b.h * 3 } : b));
    const s2 = indicators(later, H);
    const b = featuresAt({ t, h1: s2, h4: s2, d1: s2, btc1h: s2 });
    expect(b).toEqual(a);
  });
});
