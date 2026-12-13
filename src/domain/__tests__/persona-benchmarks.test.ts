import { describe, expect, it } from "vitest";

import { buildPersonaGrowth, personaEvidenceRow } from "@/domain/persona-benchmarks";

describe("persona benchmarks", () => {
  it("shows four windows together and never assigns a score", () => {
    const now = Date.parse("2026-12-13T00:00:00.000Z");
    const row = personaEvidenceRow({ axis: "A1", source: "closed_trade", observedAt: "2026-12-12T00:00:00.000Z" });
    expect(row).not.toBeNull();
    const growth = buildPersonaGrowth(row ? [row] : [], now);
    expect(growth.windows.map((window) => window.id)).toEqual(["7d", "30d", "6m", "1y"]);
    expect(growth.passMark).toBeNull();
    expect(growth.weight).toBeNull();
    expect(growth.selfScoring).toBe(false);
    expect(growth.separateFromPromotionBenchmark).toBe(true);
    for (const window of growth.windows) {
      expect(window.axes).toHaveLength(9);
      expect(window.axes.every((axis) => axis.score === null)).toBe(true);
    }
    expect(growth.windows[0]?.axes[0]).toMatchObject({ id: "A1", evidence: 1, score: null });
    expect(personaEvidenceRow({ axis: "A1", source: "self", observedAt: "2026-12-12T00:00:00.000Z" })).toBeNull();
  });
});
