import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  activeBellScan,
  bellsForEasternDate,
  offeringVisibility,
  offeringWindow,
  relayShouldYieldToScan,
  SCANS_ON_WEEKENDS_AND_HOLIDAYS,
} from "@/domain/bell-scans";
import { chiefPassFiling } from "@/domain/career-filing";
import { HOUSE_RESEARCH_STAKE_USD, housePositionSizing } from "@/domain/house-sizing";
import { learningGateProblem, learningRecord, nextLearningVersion } from "@/domain/learning-records";
import { buildPersonaGrowth } from "@/domain/persona-benchmarks";
import { advisorAfterBell, factCheckerOnDisagreement, forceAnalystVerdict, qcVerdict, routeImprovement } from "@/domain/pipeline-roles";
import { thinkTankCycleSlot } from "@/domain/muse-qc";

describe("bell-anchored scans", () => {
  it("runs London and New York every Eastern day, including a weekend and Christmas", () => {
    expect(SCANS_ON_WEEKENDS_AND_HOLIDAYS).toBe(true);
    for (const [year, month, day] of [
      [2026, 12, 12],
      [2026, 12, 13],
      [2026, 12, 25],
      [2026, 7, 4],
    ] as const) {
      const scans = bellsForEasternDate(year, month, day);
      expect(scans.map((scan) => scan.session)).toEqual(["london", "new_york"]);
      for (const scan of scans) {
        expect(Date.parse(scan.bellAt) - Date.parse(scan.triggerAt)).toBe(10 * 60 * 1000);
        expect(scan.leadMinutes).toBe(10);
      }
    }
  });

  it("keeps each scan 10 minutes before the session open across the clock-change week", () => {
    const winter = bellsForEasternDate(2026, 12, 14);
    expect(winter[0]?.bellAt).toBe("2026-12-14T08:00:00.000Z");
    expect(winter[0]?.triggerAt).toBe("2026-12-14T07:50:00.000Z");
    expect(winter[1]?.bellAt).toBe("2026-12-14T14:30:00.000Z");
    expect(winter[1]?.triggerAt).toBe("2026-12-14T14:20:00.000Z");

    const summer = bellsForEasternDate(2026, 7, 15);
    expect(summer[0]?.bellAt).toBe("2026-07-15T07:00:00.000Z");
    expect(summer[0]?.triggerAt).toBe("2026-07-15T06:50:00.000Z");
    expect(summer[1]?.triggerAt).toBe("2026-07-15T13:20:00.000Z");

    const transition = bellsForEasternDate(2026, 3, 15);
    expect(transition[0]?.bellAt).toBe("2026-03-15T08:00:00.000Z");
    expect(transition[0]?.triggerAt).toBe("2026-03-15T07:50:00.000Z");
    expect(activeBellScan(Date.parse("2026-03-15T07:50:00.000Z")).session).toBe("london");
    expect(activeBellScan(Date.parse("2026-12-12T14:20:00.000Z")).session).toBe("new_york");
    expect(thinkTankCycleSlot(Date.parse("2026-12-12T07:50:00.000Z"))).toMatchObject({
      session: "london",
      leadMinutes: 10,
      includesWeekendsAndHolidays: true,
      slotKey: "london@2026-12-12T08:00:00.000Z",
    });
  });

  it("yields the relay only during the lead and the review, and archives a setup after its window", () => {
    const trigger = Date.parse("2026-12-14T07:50:00.000Z");
    expect(relayShouldYieldToScan(trigger)).toBe(true);
    expect(relayShouldYieldToScan(Date.parse("2026-12-14T08:03:00.000Z"))).toBe(true);
    expect(relayShouldYieldToScan(Date.parse("2026-12-14T08:04:00.000Z"))).toBe(false);
    const window = offeringWindow("london", "2026-12-14T08:00:00.000Z");
    expect(offeringVisibility(Date.parse(window.start), window)).toBe("current");
    expect(offeringVisibility(Date.parse(window.end), window)).toBe("archive");
  });
});

describe("pipeline roles and runtime data", () => {
  it("files both presentations at the Chief pass and does not wait on later stages", () => {
    const filing = chiefPassFiling({
      findingKey: "top20:BTC",
      title: "BTC",
      rationale: "Public marks.",
      payload: { pair: "BTC" },
    });
    expect(filing.waitsOnAnalyst).toBe(false);
    expect(filing.waitsOnAdvisor).toBe(false);
    expect(filing.gatesBell).toBe(false);
    expect(filing.presentations).toEqual([
      { mode: "paper", armed: false, placesOrders: false },
      { mode: "live", armed: false, placesOrders: false, presentationOnly: true },
    ]);
    expect(filing.file.armed).toBe(false);
  });

  it("lets the Fact Checker correct from an independent source and keeps QC from correcting", () => {
    expect(
      factCheckerOnDisagreement({
        recorded: "1",
        recomputedFromSameSource: "2",
        independent: null,
        independentSource: null,
      }).action,
    ).toBe("unverified");
    expect(
      factCheckerOnDisagreement({
        recorded: "1",
        recomputedFromSameSource: "1",
        independent: "4",
        independentSource: "second feed",
      }),
    ).toEqual({ action: "correct", value: "4", source: "second feed" });
    expect(qcVerdict({ gateBroken: true })).toEqual({ verdict: "fail" });
    expect(qcVerdict({ gateBroken: false })).toEqual({ verdict: "pass" });
    expect(JSON.stringify(qcVerdict({ gateBroken: true }))).not.toContain("correct");
  });

  it("routes Analyst 1 up to the Advisor and does not let a stall hold the bell", () => {
    expect(routeImprovement("senior_technical_analyst_1", "Tighten the stop")).toMatchObject({
      to: "senior_technical_advisor",
    });
    expect(routeImprovement("senior_technical_advisor", "Tighten the stop")).toEqual({
      to: "chief_of_staff",
      note: "Tighten the stop",
    });
    expect(routeImprovement("senior_technical_advisor", "  ")).toEqual({ action: "delete_copy" });
    expect(forceAnalystVerdict(true)).toMatchObject({ status: "failed", holdsOffering: false, holdsBell: false });
    expect(advisorAfterBell()).toMatchObject({ status: "not_applicable", holdsOffering: false, holdsBell: false });
  });

  it("labels the house stake and refuses a learning record that would change a gate", () => {
    const sizing = housePositionSizing({ price: 100, stop: 96.5 });
    expect(sizing).toContain(`$${HOUSE_RESEARCH_STAKE_USD}`);
    expect(sizing).toContain("does not place an order");
    const scan = readFileSync(new URL("../../lib/market-conditions.server.ts", import.meta.url), "utf8");
    expect(scan).toContain("housePositionSizing");
    expect(scan).toContain("coinglassVerified: false");
    const record = learningRecord({ role: "chief_of_staff", layer: "durable", version: nextLearningVersion([1]), body: "note" });
    expect(record.version).toBe(2);
    expect(learningGateProblem(record)).toBeNull();
    expect(learningGateProblem({ changesGate: true })).toMatch(/cannot change/);
    const growth = buildPersonaGrowth([{ axis: "A1", at: "2026-12-01T00:00:00.000Z" }], Date.parse("2026-12-13T00:00:00.000Z"));
    expect(growth.scores).toBeNull();
    expect(growth.passMarks).toBeNull();
    expect(growth.selfScoring).toBe(false);
    expect(growth.windows).toHaveLength(4);
    expect(growth.windows[0]?.counts.A1).toBe(0);
    expect(growth.windows[1]?.counts.A1).toBe(1);
    expect(growth.windows[3]?.counts.A1).toBe(1);
  });

  it("keeps the runtime tables service-role only and unarmed", () => {
    const sql = readFileSync(new URL("../../../drizzle/migrations/0067_bell_scan_runtime.sql", import.meta.url), "utf8");
    expect(sql).toContain("CHECK (places_orders = false)");
    expect(sql).toContain("CHECK (paper_armed = false)");
    expect(sql).toContain("CHECK (live_armed = false)");
    expect(sql).toContain("CHECK (changes_gate = false)");
    expect(sql).toContain("think_tank_offerings_server_only");
    expect(sql).toContain("runtime records are not deleted");
    const journal = readFileSync(new URL("../../../drizzle/migrations/meta/_journal.json", import.meta.url), "utf8");
    expect(journal).toContain("0067_bell_scan_runtime");
  });
});
