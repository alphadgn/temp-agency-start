import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  PHASES,
  STAGES,
  doneSet,
  isLocked,
  nextAction,
  percentDone,
  roadmapItem,
  roadmapSummary,
  stageProgress,
  stagesOf,
} from "@/domain/trading-roadmap";
import { SECTIONS } from "@/lib/sections";

const allKeys = STAGES.flatMap((s) => s.checklist.map((i) => i.key));
const rows = (keys: string[]) =>
  keys.map((key) => ({ key, done: true, updatedAt: "2026-12-15T10:00:00.000Z" }));

describe("Trading Roadmap structure", () => {
  it("has 15 stages in order across three phases: 4 prepare, 5 paper, 6 live", () => {
    expect(STAGES.map((s) => s.n)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(PHASES.map((p) => p.id)).toEqual(["prepare", "paper", "live"]);
    expect(stagesOf("prepare").map((s) => s.n)).toEqual([1, 2, 3, 4]);
    expect(stagesOf("paper").map((s) => s.n)).toEqual([5, 6, 7, 8, 9]);
    expect(stagesOf("live").map((s) => s.n)).toEqual([10, 11, 12, 13, 14, 15]);
  });
  it("gives every item a unique key the database accepts, prefixed by its stage", () => {
    expect(new Set(allKeys).size).toBe(allKeys.length);
    for (const s of STAGES)
      for (const i of s.checklist) {
        expect(i.key).toMatch(/^s(0[1-9]|1[0-5])\.[a-z0-9_]{1,40}$/);
        expect(i.key.startsWith(`${s.id}.`)).toBe(true);
      }
  });
  it("links only to routes that exist", () => {
    for (const s of STAGES)
      for (const d of s.destinations) {
        const file =
          d.to === "/strategy"
            ? "strategy.index"
            : d.to === "/admin/risk-review"
              ? "admin_.risk-review"
              : d.to.slice(1).replace("/", ".");
        expect(
          existsSync(join(process.cwd(), "src/routes/_authenticated", `${file}.tsx`)),
          d.to,
        ).toBe(true);
      }
  });
  it("explains every partial or blocked finding", () => {
    for (const s of STAGES) {
      if (s.readiness === "blocked" || s.readiness === "partial")
        expect(s.findings.length, s.id).toBeGreaterThan(0);
      for (const f of s.findings)
        for (const text of [f.incomplete, f.why, f.next]) expect(text.length).toBeGreaterThan(5);
    }
  });
  it("uses no em dashes in its text", () => {
    expect(
      readFileSync(join(process.cwd(), "src/domain/trading-roadmap.ts"), "utf8"),
    ).not.toContain("\u2014");
  });
  it("sits in the Agency tabs between The Floor and Agency Settings", () => {
    expect(SECTIONS.agency.tabs.map((t) => t.label)).toEqual([
      "My desk",
      "Trading Configuration",
      "Strategy",
      "The Floor",
      "Trading Roadmap",
      "Agent Registration",
      "Agency Settings",
    ]);
    expect(SECTIONS.agency.tabs.find((t) => t.label === "Trading Roadmap")?.to).toBe(
      "/trading-roadmap",
    );
  });
});

describe("Trading Roadmap rules", () => {
  it("never lets a tick change system readiness", () => {
    const before = STAGES.map((s) => s.readiness);
    const summary = roadmapSummary(rows(allKeys));
    expect(STAGES.map((s) => s.readiness)).toEqual(before);
    expect(summary.blockedStages).toBe(STAGES.filter((s) => s.readiness === "blocked").length);
    expect(summary.blockedStages).toBeGreaterThan(0);
  });
  it("marks no stage VERIFIED from the audit, and keeps qualification and the live stages 10, 12, 13, 14 blocked", () => {
    expect(STAGES.some((s) => s.readiness === "verified")).toBe(false);
    for (const n of [9, 10, 12, 13, 14]) expect(STAGES[n - 1]?.readiness).toBe("blocked");
  });
  it("locks paper qualification: it cannot be ticked, and a stored tick is ignored", () => {
    const found = roadmapItem("s09.qualification");
    expect(found?.locked).toBe(true);
    const stage9 = STAGES[8]!;
    expect(isLocked(stage9, stage9.checklist.at(-1)!)).toBe(true);
    expect(stageProgress(stage9, doneSet(rows(stage9.checklist.map((i) => i.key))))).toBe(
      "in_progress",
    );
    expect(roadmapSummary(rows(allKeys)).overall).toBeLessThan(100);
  });
  it("rejects unknown items", () => {
    expect(roadmapItem("s01.nope")).toBeNull();
    expect(roadmapItem("s16.anything")).toBeNull();
  });
  it("keeps paper and live progress independent", () => {
    const paperOnly = roadmapSummary(
      rows(stagesOf("paper").flatMap((s) => s.checklist.map((i) => i.key))),
    );
    expect(paperOnly.live).toBe(0);
    expect(paperOnly.paper).toBeGreaterThan(0);
    const liveOnly = roadmapSummary(
      rows(stagesOf("live").flatMap((s) => s.checklist.map((i) => i.key))),
    );
    expect(liveOnly.paper).toBe(0);
    expect(liveOnly.live).toBeGreaterThan(0);
  });
  it("reports stage states, the next step and the last update", () => {
    const empty = roadmapSummary([]);
    expect(empty).toMatchObject({
      overall: 0,
      paper: 0,
      live: 0,
      completedStages: 0,
      lastUpdate: null,
    });
    expect(empty.next?.item.key).toBe("s01.account_access");
    const s1 = STAGES[0]!;
    const some = rows(s1.checklist.map((i) => i.key));
    some.push({ key: "s02.feeds", done: true, updatedAt: "2026-12-15T11:30:00.000Z" });
    some.push({ key: "s02.intelligence", done: false, updatedAt: "2026-12-15T09:00:00.000Z" });
    const summary = roadmapSummary(some);
    expect(summary.completedStages).toBe(1);
    expect(stageProgress(STAGES[1]!, doneSet(some))).toBe("in_progress");
    expect(summary.next?.item.key).toBe("s02.intelligence");
    expect(summary.lastUpdate).toBe("2026-12-15T11:30:00.000Z");
    expect(percentDone([s1], doneSet(some))).toBe(100);
    expect(nextAction(doneSet(rows(allKeys)))).toBeNull();
  });
});
