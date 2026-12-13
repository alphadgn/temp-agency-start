import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { PERSONA_AXES, growthChart } from "@/domain/persona-growth";

const now = Date.parse("2026-12-13T14:20:00.000Z");

describe("persona growth", () => {
  it("shows 7 days, 30 days, 6 months and 1 year together with no scores", () => {
    const chart = growthChart(now, [
      { axis: "A1", at: "2026-12-12T00:00:00.000Z", supported: true },
      { axis: "A1", at: "2026-10-01T00:00:00.000Z", supported: false },
      { axis: "A9", at: "2026-01-15T00:00:00.000Z", supported: true },
    ]);
    expect(chart.map((window) => window.label)).toEqual(["7 days", "30 days", "6 months", "1 year"]);
    expect(chart[0]?.axes).toHaveLength(PERSONA_AXES.length);
    const week = chart[0]?.axes.find((axis) => axis.id === "A1");
    expect(week).toMatchObject({ evidence: 1, supported: 1, contradicted: 0, score: null, passMark: null });
    const month = chart[1]?.axes.find((axis) => axis.id === "A1");
    expect(month).toMatchObject({ evidence: 1, supported: 1, contradicted: 0, score: null });
    const half = chart[2]?.axes.find((axis) => axis.id === "A1");
    expect(half).toMatchObject({ evidence: 2, supported: 1, contradicted: 1, score: null });
    const year = chart[3]?.axes.find((axis) => axis.id === "A9");
    expect(year?.evidence).toBe(1);
    expect(chart[2]?.axes.find((axis) => axis.id === "A9")?.evidence).toBe(0);
    expect(chart.every((window) => window.axes.every((axis) => axis.score === null && axis.passMark === null))).toBe(true);
  });

  it("keeps persona evidence append-only and service-role only", () => {
    const sql = readFileSync(new URL("../../../drizzle/migrations/0068_persona_evidence.sql", import.meta.url), "utf8");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.persona_evidence");
    expect(sql).toContain("persona evidence is append-only");
    expect(sql).toContain("BEFORE UPDATE OR DELETE");
    expect(sql).toContain("GRANT ALL ON public.persona_evidence TO service_role");
    expect(sql).toContain("REVOKE ALL ON public.persona_evidence FROM PUBLIC, anon, authenticated");
    expect(sql).not.toMatch(/score/i);
  });
});
