import { describe, expect, it } from "vitest";

import { learningFromClosedTrade, learningFromCycle, nextLearningVersion, retrieveLearning } from "@/domain/learning-records";

describe("learning records", () => {
  it("versions a cycle verdict and retrieves the latest role record", () => {
    expect(nextLearningVersion([1, 2])).toBe(3);
    const first = learningFromCycle({ cycleId: "cycle-1", passed: 1, failed: 2, at: "2026-12-13T00:00:00.000Z", version: 1 });
    const second = learningFromCycle({ cycleId: "cycle-1", passed: 2, failed: 0, at: "2026-12-13T08:00:00.000Z", version: 2 });
    const trade = learningFromClosedTrade(
      { id: "pos-1", closedAt: "2026-12-12T00:00:00.000Z", realisedUsd: 4, mode: "paper" },
      "researcher",
      1,
      "2026-12-13T00:00:00.000Z",
    );
    expect(first?.layer).toBe("working");
    expect(trade?.layer).toBe("episodic");
    expect(trade?.source).toBe("closed_trade");
    const records = [first, second, trade].flatMap((row) => (row ? [{ ...row, id: row.sourceId }] : []));
    const working = retrieveLearning(records, "chief_of_staff", "working");
    expect(working).toHaveLength(1);
    expect(working[0]?.version).toBe(2);
    expect(retrieveLearning(records, "researcher", "episodic")[0]?.sourceId).toBe("pos-1");
    expect(retrieveLearning(records, "qc", "semantic")).toEqual([]);
  });
});
