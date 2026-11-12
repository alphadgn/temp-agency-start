import { describe, expect, it } from "vitest";
import { foldCareer } from "@/domain/career";
import { trainingProgress } from "@/domain/auto-training";
import type { EmploymentEvent } from "@/domain/events";
describe("v14 sold NFT career reset", () => {
  const events: EmploymentEvent[] = [
    { id: "h1", at: 1, tempId: 1, type: "hired", startingRank: "intern", note: "first" },
    { id: "w1", at: 2, tempId: 1, type: "work_unit", desk: "training", summary: "module", xp: { amount: 20, skill: "research", reason: "training module T-01 completed" } },
    { id: "p1", at: 3, tempId: 1, type: "promotion_granted", from: "intern", to: "analyst", evidence: [] },
    { id: "h2", at: 4, tempId: 1, type: "hired", startingRank: "intern", note: "transfer" },
  ];
  it("resets sold rank and work but preserves events", () => { expect(foldCareer(1, events).rank).toBe("intern"); expect(foldCareer(1, events).xp).toBe(0); expect(events.length).toBe(4); });
  it("requires training modules again", () => { expect(trainingProgress(1, events).modulesDone).toBe(0); });
  it("leaves unsold agent rank intact", () => { const second = events.slice(0, 3).map((e) => ({ ...e, tempId: 2 })); expect(foldCareer(2, [...events, ...second]).rank).toBe("analyst"); });
});