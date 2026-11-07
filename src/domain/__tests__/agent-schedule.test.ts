import { describe, expect, it } from "vitest";

import { dueDecision, scheduleProblem, type AgentSchedule } from "@/domain/agent-schedule";

const base: AgentSchedule = { enabled: true, intervalSec: 60, activeHours: null, activeDays: null };

describe("per-agent schedule", () => {
  it("runs agents on their own intervals and skips a paused one", () => {
    const now = 1_000_000;
    expect(
      dueDecision({
        schedule: { ...base, intervalSec: 20 },
        lastRunAt: now - 20_000,
        now,
        hour: 12,
        weekday: 1,
      }).due,
    ).toBe(true);
    expect(
      dueDecision({
        schedule: { ...base, intervalSec: 60 },
        lastRunAt: now - 20_000,
        now,
        hour: 12,
        weekday: 1,
      }),
    ).toMatchObject({ due: false, reason: "not_yet" });
    expect(
      dueDecision({
        schedule: { ...base, enabled: false },
        lastRunAt: null,
        now,
        hour: 12,
        weekday: 1,
      }).reason,
    ).toBe("paused");
  });

  it("respects hours that wrap past midnight and the chosen days", () => {
    const overnight: AgentSchedule = { ...base, activeHours: { start: 22, end: 6 } };
    expect(
      dueDecision({ schedule: overnight, lastRunAt: null, now: 0, hour: 23, weekday: 1 }).due,
    ).toBe(true);
    expect(
      dueDecision({ schedule: overnight, lastRunAt: null, now: 0, hour: 12, weekday: 1 }).reason,
    ).toBe("off_hours");
    expect(
      dueDecision({
        schedule: { ...base, activeDays: [1, 2, 3, 4, 5] },
        lastRunAt: null,
        now: 0,
        hour: 12,
        weekday: 0,
      }).reason,
    ).toBe("off_day");
  });

  it("refuses an interval under 15 seconds", () => {
    expect(scheduleProblem({ ...base, intervalSec: 2 })).toMatch(/15 seconds/);
    expect(scheduleProblem(base)).toBeNull();
  });
});
