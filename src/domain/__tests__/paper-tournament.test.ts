import { describe, expect, it } from "vitest";

import {
  INITIAL_SLOTS, INITIAL_RESERVE_USD, PAPER_ACCOUNT_USD, SPOT_STAKE_USD, KALSHI_MAX_STAKE_USD,
  allocationTotal, candidateStats, challengerFunding, gateStatus, hasStopAndTrail, kalshiNet, kalshiQuarterKelly,
  limitFillBar, realAccountView, resolveSpotPlan, retirementCheck, spotNet, stepSpotBar, walkBook, freeCashUsd,
} from "../paper-tournament";
import { kalshiTakerFee } from "../kalshi-event-edge";

const DAY = 86_400_000;
const trades = (nets: number[], start = 0, gapDays = 1) => nets.map((n, i) => ({ openedAt: start + i * gapDays * DAY, closedAt: start + i * gapDays * DAY + 1000, netUsd: n }));

describe("founder's starting split (Q6)", () => {
  it("adds up to the $10,000 paper account", () => {
    expect(PAPER_ACCOUNT_USD).toBe(10_000);
    expect(allocationTotal()).toBe(10_000);
    expect(INITIAL_RESERVE_USD).toBe(1_500);
  });
  it("is 5 x $600 Re-entry, $1,000 paper copy, 2 x $500 Hedge, 2 x $500 Pullback, $2,500 Kalshi", () => {
    const by = (s: string) => INITIAL_SLOTS.filter((x) => x.strategy === s).map((x) => x.budgetUsd);
    expect(INITIAL_SLOTS.filter((s) => s.source.kind === "sweep" && s.strategy === "reentry").map((s) => s.budgetUsd)).toEqual([600, 600, 600, 600, 600]);
    expect(INITIAL_SLOTS.find((s) => s.source.kind === "paper_copy")?.budgetUsd).toBe(1_000);
    expect(by("hedge")).toEqual([500, 500]);
    expect(by("pullback")).toEqual([500, 500]);
    expect(by("kalshi_model")).toEqual([2_500]);
  });
  it("uses a $10 paper stake for spot and caps Kalshi at $10", () => {
    expect(SPOT_STAKE_USD).toBe(10);
    expect(KALSHI_MAX_STAKE_USD).toBe(10);
  });
});

describe("house stop rule", () => {
  it("admits only configurations with a stop AND a trailing stop", () => {
    expect(hasStopAndTrail({ stop: { kind: "atr", mult: 2 }, trail: { kind: "after_1r" } })).toBe(true);
    expect(hasStopAndTrail({ stop: { kind: "pct", pct: 4 }, trail: { kind: "off" } })).toBe(false);
  });
});

describe("retirement (Q2)", () => {
  it("retires after 10 losing trades while net negative", () => {
    const s = candidateStats(trades([...Array(10).fill(-1), 2]), 600, 0, 20 * DAY);
    expect(s.losses).toBe(10);
    expect(retirementCheck(s).retire).toBe(true);
  });
  it("keeps a net-positive candidate running even with 10 losers", () => {
    const s = candidateStats(trades([...Array(10).fill(-1), 20]), 600, 0, 20 * DAY);
    expect(retirementCheck(s).retire).toBe(false);
  });
  it("keeps a net-negative candidate with only 9 losers", () => {
    expect(retirementCheck(candidateStats(trades(Array(9).fill(-1)), 600, 0, 20 * DAY)).retire).toBe(false);
  });
  it("funds a challenger from the remaining budget plus $250 of the reserve", () => {
    expect(challengerFunding(580, 1500)).toEqual({ budgetUsd: 830, fromRetiredUsd: 580, fromReserveUsd: 250 });
    expect(challengerFunding(580, 100)).toEqual({ budgetUsd: 680, fromRetiredUsd: 580, fromReserveUsd: 100 });
  });
});

describe("gate status", () => {
  it("says not enough trades yet before the 7-day screen", () => {
    const t = trades(Array(60).fill(1), 0, 0.05);
    const s = candidateStats(t, 600, 0, 5 * DAY);
    const g = gateStatus({ stats: s, trades: t, budgetUsd: 600, stakeUsd: 10, startedAt: 0, now: 5 * DAY, pLoss90: null });
    expect(g.state).toBe("not_enough");
    expect(g.label).toContain("Not enough trades yet");
  });
  it("needs 12 trades as well as 7 days for the screen", () => {
    const t = trades(Array(11).fill(1), 0, 0.5);
    const s = candidateStats(t, 600, 0, 8 * DAY);
    expect(gateStatus({ stats: s, trades: t, budgetUsd: 600, stakeUsd: 10, startedAt: 0, now: 8 * DAY, pLoss90: null }).state).toBe("not_enough");
  });
  it("marks a winner provisional after 7 days and 12 trades, never Playbook", () => {
    const t = trades([...Array(10).fill(2), -1, -1], 0, 0.5);
    const s = candidateStats(t, 600, 0, 7 * DAY);
    const g = gateStatus({ stats: s, trades: t, budgetUsd: 600, stakeUsd: 10, startedAt: 0, now: 7 * DAY, pLoss90: 0.1 });
    expect(g.state).toBe("provisional");
    expect(g.full).toBeNull();
  });
  it("fails the screen when net is not above $0", () => {
    const t = trades([...Array(6).fill(1), ...Array(6).fill(-1.5)], 0, 0.5);
    const s = candidateStats(t, 600, 0, 7 * DAY);
    const g = gateStatus({ stats: s, trades: t, budgetUsd: 600, stakeUsd: 10, startedAt: 0, now: 7 * DAY, pLoss90: null });
    expect(g.state).toBe("screen_failing");
  });
  it("fails the screen when profit factor is below 1.2", () => {
    const t = trades([...Array(6).fill(1.1), ...Array(6).fill(-1)], 0, 0.5);
    const s = candidateStats(t, 600, 0, 7 * DAY);
    expect(gateStatus({ stats: s, trades: t, budgetUsd: 600, stakeUsd: 10, startedAt: 0, now: 7 * DAY, pLoss90: null }).state).toBe("screen_failing");
  });
  it("judges drawdown against 8.5% of the candidate's own sub-budget", () => {
    const t = trades([...Array(30).fill(2), -60, ...Array(30).fill(2)], 0, 0.5);
    const s = candidateStats(t, 600, 0, 40 * DAY);
    const g = gateStatus({ stats: s, trades: t, budgetUsd: 600, stakeUsd: 10, startedAt: 0, now: 40 * DAY, pLoss90: 0.1 });
    expect(s.maxDrawdownUsd).toBe(60);
    expect(g.state).toBe("failing");
    expect(g.reasons.join(" ")).toContain("8.5%");
  });
  it("shows the real-account view scaled to the $6 live stake against 8.5% of $27.94", () => {
    expect(realAccountView(10, 10)).toEqual({ scaledDrawdownUsd: 6, limitUsd: 2.37, fits: false });
  });
});

describe("book walk and fills", () => {
  it("walks the asks for a $10 stake", () => {
    const w = walkBook([{ price: 100, qty: 0.05 }, { price: 101, qty: 1 }], { usd: 10 });
    expect(w.complete).toBe(true);
    expect(w.notional).toBeCloseTo(10, 9);
    expect(w.avgPrice!).toBeGreaterThan(100);
    expect(w.levels).toBe(2);
  });
  it("reports an incomplete walk when the visible book runs out", () => {
    expect(walkBook([{ price: 100, qty: 0.01 }], { usd: 10 }).complete).toBe(false);
  });
  it("fills a buy limit only when the low trades through by a tick", () => {
    const bars = [{ t: 0, o: 101, h: 101, l: 100, c: 100.5 }, { t: 60_000, o: 100.5, h: 101, l: 99.99, c: 100 }];
    expect(limitFillBar(100, 0.01, bars)?.t).toBe(60_000);
    expect(limitFillBar(100, 0.01, bars.slice(0, 1))).toBeNull();
  });
  it("takes the stop first and caps a taker exit at the stop", () => {
    const plan = resolveSpotPlan({ order: "taker", cancelBars: 0, stop: { kind: "pct", pct: 2 }, trail: { kind: "pct", pct: 3 }, tpPct: 5 }, 100, 1, 0.01)!;
    const r = stepSpotBar(plan, { high: 100, fillBarT: null, stopLimit: null }, { t: 0, o: 99, h: 106, l: 97, c: 98 });
    expect(r.action).toEqual({ kind: "taker", level: 98, reason: "fixed_stop" });
  });
  it("starts the 3x ATR trail only after +1R", () => {
    const plan = resolveSpotPlan({ order: "maker_entry_tp", cancelBars: 3, stop: { kind: "pct", pct: 2 }, trail: { kind: "atr_after_1r", mult: 3 }, tpPct: null }, 100, 1, 0.01)!;
    expect(plan.activation).toBeCloseTo(102, 9);
    expect(plan.trailDist).toBeCloseTo(0.03, 9);
  });
  it("nets fees on both sides", () => {
    expect(spotNet({ qty: 0.1, entry: 100, exit: 110, entryFeeUsd: 0.04, exitFeeRate: 0.008 }).netUsd).toBeCloseTo(1 - 0.04 - 0.088, 6);
  });
  it("free cash subtracts what is open or resting", () => {
    expect(freeCashUsd(600, -5, 20)).toBe(575);
  });
});

describe("Kalshi sizing", () => {
  it("is quarter Kelly capped at $10 and at the depth at the best ask", () => {
    const s = kalshiQuarterKelly({ p: 0.8, price: 0.5, feeMultiplier: 1, equityUsd: 2500, depthContracts: 1000 });
    expect(s.costUsd + s.feeUsd).toBeLessThanOrEqual(10);
    expect(s.contracts).toBeGreaterThan(0);
    const thin = kalshiQuarterKelly({ p: 0.8, price: 0.5, feeMultiplier: 1, equityUsd: 2500, depthContracts: 3 });
    expect(thin.contracts).toBe(3);
  });
  it("buys nothing without an edge after the fee", () => {
    expect(kalshiQuarterKelly({ p: 0.5, price: 0.5, feeMultiplier: 1, equityUsd: 2500, depthContracts: 100 }).contracts).toBe(0);
  });
  it("loses at most the premium plus the fee", () => {
    expect(kalshiNet({ contracts: 10, price: 0.4, feeUsd: kalshiTakerFee(0.4, 10), won: false })).toBeCloseTo(-4 - kalshiTakerFee(0.4, 10), 6);
  });
});

describe("research agent naming and the prediction-market opt-in", () => {
  it("names the starting Re-entry agents Re-entry1..5 in sweep order and the limit + trail one Re-entry6", async () => {
    const { INITIAL_SLOTS } = await import("../paper-tournament");
    expect(INITIAL_SLOTS.filter((s) => s.strategy === "reentry").map((s) => s.name)).toEqual(["Re-entry1", "Re-entry2", "Re-entry3", "Re-entry4", "Re-entry5", "Re-entry6"]);
  });
  it("continues the numbering for new Re-entry challengers, never reusing a number", async () => {
    const { nextReentryAgentName } = await import("../paper-tournament");
    expect(nextReentryAgentName(["Re-entry1", "Re-entry6", "Pullback sweep #1", "Kalshi prediction-market model"])).toBe("Re-entry7");
    expect(nextReentryAgentName(["Re-entry1", "Re-entry2", "Re-entry3", "Re-entry4", "Re-entry5", "Re-entry6", "Re-entry7"])).toBe("Re-entry8");
  });
  it("keeps prediction-market agents and entries off until the holder opts in", async () => {
    const { agentMayTrade, PREDICTION_OFF_TEXT } = await import("../paper-tournament");
    expect(agentMayTrade("prediction", false)).toBe(false);
    expect(agentMayTrade("prediction", true)).toBe(true);
    expect(agentMayTrade("crypto", false)).toBe(true);
    expect(PREDICTION_OFF_TEXT).toBe("Off: turn on prediction-market betting to use");
  });
});
