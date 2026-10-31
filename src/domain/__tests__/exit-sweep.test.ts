import { describe, expect, it } from "vitest";

import {
  monthBook,
  pbo,
  pickOnTrain,
  profitabilityGate,
  runSweep,
  sensible,
  sweepGrid,
  walkSweep,
  type SweepBars,
  type SweepCandidate,
  type SweepConfig,
} from "../exit-sweep";

const M = 60_000;
function bars(rows: [number, number, number, number][], t0 = 0): SweepBars {
  const n = rows.length;
  const f = (k: number) => Float64Array.from(rows.map((r) => r[k]!));
  return { pair: "XBT/USDC", t: Float64Array.from({ length: n }, (_, i) => t0 + i * M), o: f(0), h: f(1), l: f(2), c: f(3), orderMin: 1e-9, costMin: null, barMs: M, tick: 0.01 };
}
const costs = { stakeUsd: 6, takerFee: 0.008, makerFee: 0.004, slippageBps: 25 };
const cand = (limit: number, atrPct: number | null = 1): SweepCandidate => ({ pair: "XBT/USDC", t: 0, limit, atrPct });
const base: SweepConfig = { order: "taker", cancelBars: 0, stop: { kind: "pct", pct: 2 }, trail: { kind: "off" }, tpPct: 5 };

describe("maker realism", () => {
  it("a maker entry fills only when price trades a tick through the limit", () => {
    const touch = bars([[100, 100.5, 100, 100.2], [100.2, 106, 100.1, 105]]);
    const w = walkSweep(touch, 0, cand(100), { ...base, order: "maker_entry_tp", cancelBars: 3 }, costs);
    expect(w.missedEntry).toBe(true);
    const through = bars([[100, 100.5, 99.99, 100.2], [100.2, 106, 100.1, 105]]);
    const w2 = walkSweep(through, 0, cand(100), { ...base, order: "maker_entry_tp", cancelBars: 3 }, costs);
    expect(w2.missedEntry).toBe(false);
    expect(w2.trade?.reason).toBe("take_profit");
  });

  it("an entry limit unfilled after N bars is cancelled", () => {
    const b = bars([[100, 101, 100, 100.5], [100.5, 101, 100.2, 100.6], [100.6, 101, 99, 100]]);
    expect(walkSweep(b, 0, cand(100), { ...base, order: "maker_entry_tp", cancelBars: 1 }, costs).missedEntry).toBe(true);
    expect(walkSweep(b, 0, cand(100), { ...base, order: "maker_entry_tp", cancelBars: 3 }, costs).missedEntry).toBe(false);
  });

  it("the take-profit cannot fill on the bar a maker entry fills", () => {
    const b = bars([[100, 106, 99.9, 105], [105, 104.9, 104, 104.5]]);
    const w = walkSweep(b, 0, cand(100), { ...base, order: "maker_entry_tp", cancelBars: 1 }, costs);
    expect(w.open).toBe(true);
  });

  it("a maker stop that never refills falls back to a taker exit and is counted", () => {
    const b = bars([[100, 100, 99.9, 100], [100, 100, 97, 97], [97, 97.5, 96, 96.5], [96.5, 96.6, 95, 95]]);
    const w = walkSweep(b, 0, cand(100), { ...base, order: "maker_all", cancelBars: 1 }, costs);
    expect(w.fallback).toBe(true);
    expect(w.trade?.reason).toBe("fixed_stop");
  });

  it("a taker trade pays 0.80% each way plus 25 bps slippage", () => {
    const b = bars([[100, 100, 100, 100], [100, 106, 100, 105]]);
    const w = walkSweep(b, 0, cand(100), base, costs);
    const entry = 100 * 1.0025;
    const exit = entry * 1.05 * 0.9975;
    const pnl = (6 / entry) * exit - 6 - 0.008 * 6 - 0.008 * (6 / entry) * exit;
    expect(w.trade!.pnlUsd).toBeCloseTo(pnl, 10);
  });

  it("a stop and the target on the same bar count as the stop", () => {
    const b = bars([[100, 100, 100, 100], [100, 110, 90, 100]]);
    expect(walkSweep(b, 0, cand(100), base, costs).trade?.reason).toBe("fixed_stop");
  });

  it("an ATR stop without ATR skips the trade", () => {
    const b = bars([[100, 100, 100, 100]]);
    const r = runSweep({ bars: new Map([["XBT/USDC", b]]), candidates: [cand(100, null)], cfg: { ...base, stop: { kind: "atr", mult: 2 } }, costs });
    expect(r.skippedNoAtr).toBe(1);
  });
});

describe("grid", () => {
  it("skips a trailing stop tighter than the fixed stop and no exit but the stop", () => {
    expect(sensible({ kind: "pct", pct: 4 }, { kind: "pct", pct: 2 }, 5)).toBe(false);
    expect(sensible({ kind: "atr", mult: 3 }, { kind: "atr", mult: 2 }, 5)).toBe(false);
    expect(sensible({ kind: "pct", pct: 2 }, { kind: "off" }, null)).toBe(false);
    expect(sensible({ kind: "pct", pct: 3 }, { kind: "pct", pct: 3 }, null)).toBe(true);
    expect(sweepGrid().length).toBe(850);
  });
});

describe("profitability gate", () => {
  const ok = { netPnlUsd: 10, profitFactor: 1.3, trades: 150, positiveWindows: 15, windows: 24, pLoss90: 0.3, maxDrawdownUsd: 2 };
  it("passes only when every condition holds", () => {
    expect(profitabilityGate(ok, 27.94, 6).pass).toBe(true);
    expect(profitabilityGate({ ...ok, profitFactor: 1.19 }, 27.94, 6).pass).toBe(false);
    expect(profitabilityGate({ ...ok, trades: 99 }, 27.94, 6).pass).toBe(false);
    expect(profitabilityGate({ ...ok, positiveWindows: 14 }, 27.94, 6).pass).toBe(false);
    expect(profitabilityGate({ ...ok, pLoss90: 0.4 }, 27.94, 6).pass).toBe(false);
    expect(profitabilityGate({ ...ok, netPnlUsd: 0 }, 27.94, 6).pass).toBe(false);
  });
  it("drawdown limit is 8.5% of the account ($2.37 on $27.94) and states the size that would fit", () => {
    const g = profitabilityGate({ ...ok, maxDrawdownUsd: 6.12 }, 27.94, 6, 5.31);
    expect(g.pass).toBe(false);
    expect(g.fitsAccountUsd).toBe(72);
    expect(g.fitsStakeUsd).toBeCloseTo(2.33, 2);
    expect(g.reasons.at(-1)).toContain("below Kraken's $5.31 minimum");
    expect(profitabilityGate({ ...ok, maxDrawdownUsd: 2.37 }, 27.94, 6).pass).toBe(true);
  });
});

describe("walk-forward picker and overfitting", () => {
  it("picks on train months only", () => {
    const a = monthBook([{ openedAt: Date.UTC(2020, 0, 5), pnlUsd: 5 }, { openedAt: Date.UTC(2021, 0, 5), pnlUsd: -50 }], 24, 2020);
    const b = monthBook([{ openedAt: Date.UTC(2020, 0, 5), pnlUsd: 1 }, { openedAt: Date.UTC(2021, 0, 5), pnlUsd: 50 }], 24, 2020);
    const p = pickOnTrain([{ key: "a", book: a }, { key: "b", book: b }], 0, 12, 1);
    expect(p?.key).toBe("a");
    expect(pickOnTrain([{ key: "a", book: a }], 0, 12, 2)).toBeNull();
  });
  it("PBO is high when the in-sample winner is noise", () => {
    const rows = Array.from({ length: 20 }, (_, i) => Float64Array.from({ length: 24 }, (_, t) => Math.sin(i * 7.3 + t * 3.1)));
    const r = pbo(rows, 12);
    expect(r.combinations).toBe(924);
    expect(r.pbo).not.toBeNull();
    const skill = Array.from({ length: 20 }, (_, i) => Float64Array.from({ length: 24 }, () => i));
    expect(pbo(skill, 12).pbo).toBe(0);
  });
});
