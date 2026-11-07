import { describe, expect, it } from "vitest";
import { paperAdjustment, REVIEW_PAPER_BUDGET, REVIEW_PAPER_STAKE } from "../review-paper";

const suggestion = { setting: "stop_loss_pct", current: "3.5%", suggested: "2%", why: "Review", expectedEffect: "Lower risk", label: "holder choice" as const };
const config = { type: "spot", signal: { kind: "reentry", tf: 60, floorPoints: 1.5 }, exit: { order: "taker", cancelBars: 0, stop: { kind: "pct", pct: 3.5 }, trail: { kind: "pct", pct: 3.5 }, tpPct: 7.5 }, sweep: { passed: true } };

describe("review suggestion paper isolation", () => {
  it("changes only the proposed exit on a copy and discards inherited evidence", () => {
    const result = paperAdjustment(suggestion, config);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.reason);
    expect(result.config["exit"]).toEqual({ ...config.exit, stop: { kind: "pct", pct: 2 } });
    expect(result.config["signal"]).toEqual(config.signal);
    expect(result.config["sweep"]).toBeNull();
    expect(config.exit.stop.pct).toBe(3.5);
  });
  it("requires both stops", () => expect(paperAdjustment(suggestion, { ...config, exit: { ...config.exit, trail: { kind: "off" } } }).ok).toBe(false));
  it("rejects stale or mismatched bases", () => expect(paperAdjustment({ ...suggestion, current: "5%" }, config).ok).toBe(false));
  it("never parses a number out of ambiguous prose", () => expect(paperAdjustment({ ...suggestion, suggested: "2% to 4%" }, config).ok).toBe(false));
  it("cannot change live authority", () => expect(paperAdjustment({ ...suggestion, setting: "automatic", suggested: "1" }, config).ok).toBe(false));
  it("refuses app-enforced settings", () => expect(paperAdjustment({ ...suggestion, label: "applied by the app" }, config).ok).toBe(false));
  it("does not convert an ATR stop into a fixed percentage", () => expect(paperAdjustment(suggestion, { ...config, exit: { ...config.exit, stop: { kind: "atr", mult: 3 } } }).ok).toBe(false));
  it("keeps the approved $250 challenger budget", () => expect(REVIEW_PAPER_BUDGET).toBe(250));
  it("keeps the approved $10 paper stake", () => expect(REVIEW_PAPER_STAKE).toBe(10));
});