import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

import { learningFromClosedTrade, learningFromCycle, nextLearningVersion, retrieveLearning } from "@/domain/learning-memory";

describe("learning memory", () => {
  it("versions cycle verdicts and retrieves them by role without scoring", () => {
    const first = learningFromCycle({ slot: "london:2026-12-13", passed: 1, failed: 2, at: "2026-12-13T08:00:00.000Z", priorVersions: 0 });
    const second = learningFromCycle({ slot: "new_york:2026-12-13", passed: 0, failed: 1, at: "2026-12-13T14:30:00.000Z", priorVersions: first.version });
    expect(first.version).toBe(1);
    expect(second.version).toBe(2);
    expect(second.layer).toBe("episodic");
    expect(retrieveLearning([second, first], "chief_of_staff", "episodic").map((row) => row.version)).toEqual([1, 2]);
    expect(retrieveLearning([first], "researcher", "episodic")).toEqual([]);
    expect(nextLearningVersion([first, second], "chief_of_staff", "episodic")).toBe(3);
  });

  it("records a closed trade and ignores an open one", () => {
    expect(learningFromClosedTrade({
      role: "researcher",
      tradeId: "T1",
      closed: false,
      outcome: "still open",
      at: "2026-12-13T08:00:00.000Z",
      priorVersions: 0,
    })).toBeNull();
    const closed = learningFromClosedTrade({
      role: "researcher",
      tradeId: "T1",
      closed: true,
      outcome: "Stopped out. The stop was inside the planned level.",
      at: "2026-12-13T08:00:00.000Z",
      priorVersions: 4,
    });
    expect(closed).toMatchObject({ kind: "closed_trade", version: 5, sourceRef: "trade:T1", layer: "episodic" });
  });

  it("keeps learning records append-only and away from order placement", () => {
    const sql = readFileSync(new URL("../../../drizzle/migrations/0069_learning_records.sql", import.meta.url), "utf8");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.learning_records");
    expect(sql).toContain("BEFORE UPDATE OR DELETE");
    expect(sql).toContain("REVOKE ALL ON public.learning_records FROM PUBLIC, anon, authenticated");
    const server = readFileSync(new URL("../../lib/learning.server.ts", import.meta.url), "utf8");
    expect(server).not.toMatch(/confirmCore|placeSpotOrder|LIVE_ROUTE_ACTIVE/);
  });
});
