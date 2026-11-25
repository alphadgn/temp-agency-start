import { describe, expect, it } from "vitest";
import { buildHireProgress, STALL_GRACE_MS } from "@/domain/hire-progress";
import { PROBATION } from "@/domain/auto-training";
import type { EmploymentEvent } from "@/domain/events";

const BASE_TIME = Date.parse("2026-11-25T08:00:00.000Z");

describe("buildHireProgress", () => {
  it("classifies posted, training, awaiting countersign, and stalled TEMPs with exact summary counts", () => {
    const events: EmploymentEvent[] = [
      { id: "e1", at: BASE_TIME, tempId: 1, type: "hired", startingRank: "intern", note: "hired" },
      { id: "e2", at: BASE_TIME + 1_000, tempId: 1, type: "promotion_granted", from: "intern", to: "analyst", evidence: ["PROB-1"] },
      { id: "e3", at: BASE_TIME + STALL_GRACE_MS, tempId: 2, type: "hired", startingRank: "intern", note: "hired" },
      {
        id: "e4",
        at: BASE_TIME + STALL_GRACE_MS + 1_000,
        tempId: 2,
        type: "assignment_given",
        assignmentId: "PROB-2",
        jobId: PROBATION.jobId,
        desk: "training",
        title: PROBATION.title,
        decisionsRequired: PROBATION.decisionsRequired,
        mandateDrawdownBps: PROBATION.mandateDrawdownBps,
        mandateTurnoverTurns: PROBATION.mandateTurnoverTurns,
        xpOnSeal: PROBATION.xpOnSeal,
        xpSkill: PROBATION.xpSkill,
      },
      { id: "e5", at: BASE_TIME, tempId: 3, type: "hired", startingRank: "intern", note: "hired" },
      { id: "e6", at: BASE_TIME, tempId: 4, type: "hired", startingRank: "intern", note: "hired" },
      { id: "e7", at: BASE_TIME, tempId: 5, type: "hired", startingRank: "intern", note: "hired" },
      { id: "e8", at: BASE_TIME + 5_000, tempId: 5, type: "promotion_earned", from: "intern", to: "analyst", evidence: ["PROB-5"] },
    ];

    const now = BASE_TIME + STALL_GRACE_MS + 60_000;
    const { items, summary } = buildHireProgress({
      events,
      assignments: [
        { tempId: 1, desk: "research_ii", venue: "kraken", active: true, createdAt: new Date(BASE_TIME).toISOString() },
        { tempId: 2, desk: "training", venue: "kraken", active: true, createdAt: new Date(BASE_TIME).toISOString() },
        { tempId: 3, desk: "training", venue: "kraken", active: true, createdAt: new Date(BASE_TIME).toISOString() },
        { tempId: 4, desk: "training", venue: "kraken", active: true, createdAt: new Date(BASE_TIME).toISOString() },
        { tempId: 5, desk: "training", venue: "kraken", active: true, createdAt: new Date(BASE_TIME).toISOString() },
      ],
      heldTokenIds: [1, 2, 3, 5],
      now,
    });

    expect(summary).toEqual({ hired: 5, posted: 1, training: 2, stalled: 2 });

    const byId = new Map(items.map((i) => [i.tempId, i]));
    expect(byId.get(1)?.stage).toBe("posted");
    expect(byId.get(1)?.segmentsCompleted).toBe(4);
    expect(byId.get(2)?.stage).toBe("training");
    expect(byId.get(3)?.stage).toBe("stalled");
    expect(byId.get(3)?.stallReason).toBe("awaiting_enrolment");
    expect(byId.get(3)?.canRerunTraining).toBe(true);
    expect(byId.get(4)?.stage).toBe("stalled");
    expect(byId.get(4)?.stallReason).toBe("unverified_wallet");
    expect(byId.get(4)?.canRerunTraining).toBe(false);
    expect(byId.get(5)?.stage).toBe("awaiting_countersign");
    expect(byId.get(5)?.pendingPromotionTo).toBe("analyst");
  });
});