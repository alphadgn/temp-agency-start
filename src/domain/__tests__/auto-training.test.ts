import { describe, expect, it } from "vitest";

import { foldCareer } from "../career";
import type { EmploymentEvent } from "../events";
import { TRAINING_MODULES } from "../jobs";
import { PROBATION, trainingStep, trainingProgress, type PaperMarket } from "../auto-training";

const T0 = Date.UTC(2026, 9, 1, 12);
const MIN = 60_000;
const TOTAL_MINUTES = TRAINING_MODULES.reduce((s, m) => s + m.minutes, 0);

let n = 0;
const id = () => `t-${n++}`;

const hired: EmploymentEvent = {
  id: "h",
  at: T0,
  tempId: 7,
  type: "hired",
  startingRank: "intern",
  note: "test",
};

function markets(count: number, venueYesCents = 50): PaperMarket[] {
  return Array.from({ length: count }, (_, i) => ({
    question: `Will BTC be above ${100 + i}k?`,
    venueYesCents,
    modelYesCents: 50 + (i % 3) * 5,
    outcome: "yes" as const,
    edgePoints: (i % 3) * 5,
    edgeFloorPoints: 6,
    actionable: i % 3 === 2,
  }));
}

function run(events: EmploymentEvent[], at: number, board: PaperMarket[] | null) {
  const step = trainingStep(7, events, at, board, id);
  events.push(...step.events);
  return step;
}

describe("automatic training", () => {
  it("enrols on hire and promotes to Analyst once modules and paper decisions are done", () => {
    const events: EmploymentEvent[] = [hired];
    const board = markets(20);

    const first = run(events, T0, board);
    expect(first.events.some((e) => e.type === "assignment_given")).toBe(true);
    expect(foldCareer(7, events).rank).toBe("intern");

    // Ticks every 15 minutes until the modules have all had their time.
    let promotedAt: number | null = null;
    for (let t = T0 + 15 * MIN; t <= T0 + (TOTAL_MINUTES + 30) * MIN; t += 15 * MIN) {
      const step = run(events, t, board);
      if (step.promotedTo) {
        promotedAt = t;
        break;
      }
    }

    expect(promotedAt).not.toBeNull();
    expect(promotedAt!).toBeGreaterThanOrEqual(T0 + TOTAL_MINUTES * MIN);
    const career = foldCareer(7, events);
    expect(career.rank).toBe("analyst");
    expect(events.filter((e) => e.type === "decision")).toHaveLength(PROBATION.decisionsRequired);
    expect(trainingProgress(7, events).training).toBe(false);

    // Trained: nothing more is appended.
    expect(run(events, promotedAt! + 60 * MIN, board).events).toHaveLength(0);
  });

  it("does not finish a module before its stated time", () => {
    const events: EmploymentEvent[] = [hired];
    run(events, T0, null);
    run(events, T0 + (TRAINING_MODULES[0]!.minutes - 1) * MIN, null);
    expect(trainingProgress(7, events).modulesDone).toBe(0);
    run(events, T0 + TRAINING_MODULES[0]!.minutes * MIN, null);
    expect(trainingProgress(7, events).modulesDone).toBe(1);
  });

  it("starts a fresh probation when the paper book breaches its mandate", () => {
    const events: EmploymentEvent[] = [hired];
    // Every market is a take at 50c...
    const entry = markets(12).map((m) => ({ ...m, actionable: true }));
    for (let t = T0; t <= T0 + TOTAL_MINUTES * MIN; t += 15 * MIN) run(events, t, entry);
    // ...and every one has collapsed to 1c when the probation seals.
    const crashed = entry.map((m) => ({ ...m, venueYesCents: 1 }));
    const step = run(events, T0 + (TOTAL_MINUTES + 15) * MIN, crashed);
    expect(step.events.some((e) => e.type === "assignment_sealed")).toBe(true);
    expect(step.promotedTo).toBeNull();
    expect(foldCareer(7, events).rank).toBe("intern");

    const next = run(events, T0 + (TOTAL_MINUTES + 30) * MIN, crashed);
    expect(next.events.some((e) => e.type === "assignment_given")).toBe(true);
  });

  it("leaves a TEMP that was never hired alone", () => {
    expect(trainingStep(9, [hired], T0, markets(5), id).events).toHaveLength(0);
  });
});
