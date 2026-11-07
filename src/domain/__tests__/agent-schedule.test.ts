import { describe, expect, it } from "vitest";
import { agentDue, agentNextDue, scheduledOutcome } from "../agent-schedule";

describe("per-agent entry timing", () => {
  const lastRun = "2026-11-07T12:00:00.000Z";
  it("runs a 15-minute agent exactly when due", () => {
    expect(agentDue({ enabled: true, lastRun, intervalMinutes: 15, now: Date.parse(lastRun) + 899_999 })).toBe(false);
    expect(agentDue({ enabled: true, lastRun, intervalMinutes: 15, now: Date.parse(lastRun) + 900_000 })).toBe(true);
  });
  it("an agent turned off does not run even with no previous run", () => {
    expect(agentDue({ enabled: false, lastRun: null, intervalMinutes: 1, now: Date.parse(lastRun) })).toBe(false);
  });
  it("first enabled run is immediately due", () => {
    expect(agentDue({ enabled: true, lastRun: null, intervalMinutes: 1440, now: Date.parse(lastRun) })).toBe(true);
  });
  it("different agents keep independent next-due times", () => {
    expect(agentNextDue(lastRun, 1)).toBe(Date.parse("2026-11-07T12:01:00Z"));
    expect(agentNextDue(lastRun, 240)).toBe(Date.parse("2026-11-07T16:00:00Z"));
  });
  it("invalid saved timestamps fail closed", () => {
    expect(agentDue({ enabled: true, lastRun: "invalid", intervalMinutes: 1, now: Date.parse(lastRun) })).toBe(false);
  });
  it("no-entry records keep the refusal reason", () => {
    expect(scheduledOutcome({ proposed: 0, notes: ["Trading is paused, so the desk did not run."], bookSizeSource: "paused" })).toEqual({ status: "no_entry", reason: "Trading is paused, so the desk did not run." });
  });
});