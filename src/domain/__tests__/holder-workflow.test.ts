import { describe, expect, it } from "vitest";
import { latestTradePerAgent } from "../agent-trade-summary";
import { shouldOfferTutorial, tutorialStep } from "../holder-tutorial";
describe("homepage one trade per TEMP", () => {
  it("prefers an open trade even when a newer completed trade exists", () => {
    expect(latestTradePerAgent([{ id: "open", tempId: 25, openedAt: "2026-10-22", exitAt: null }, { id: "closed", tempId: 25, openedAt: "2026-10-23", exitAt: "2026-10-24" }]).map(r => r.id)).toEqual(["open"]);
  });
  it("chooses the most recently completed trade when none are open", () => {
    expect(latestTradePerAgent([{ id: "old", tempId: 25, openedAt: "2026-10-22", exitAt: "2026-10-23" }, { id: "recent", tempId: 25, openedAt: "2026-10-21", exitAt: "2026-10-24" }]).map(r => r.id)).toEqual(["recent"]);
  });
  it("shows only the most recent open trade for each agent", () => {
    expect(latestTradePerAgent([{ id: "a", tempId: 25, openedAt: "2026-10-22", exitAt: null }, { id: "b", tempId: 25, openedAt: "2026-10-23", exitAt: null }, { id: "c", tempId: 26, openedAt: "2026-10-21", exitAt: null }]).map(r => r.id)).toEqual(["b", "c"]);
  });
});
describe("first-time tutorial progress", () => {
  it("offers first sign-in and incomplete tutorials, not dismissed ones", () => {
    expect(shouldOfferTutorial(null)).toBe(true);
    expect(shouldOfferTutorial({ mode: "paper", step: 2, dismissed: false })).toBe(true);
    expect(shouldOfferTutorial({ mode: "live", step: 5, dismissed: true })).toBe(false);
  });
  it("limits navigation to the six frames", () => { expect(tutorialStep(20)).toBe(5); expect(tutorialStep(-2)).toBe(0); });
});