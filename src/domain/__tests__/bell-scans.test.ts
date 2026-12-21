import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { assembleBellStages, emptyScanFacts, mergeOfferingAmendment, type ClearedSetup } from "@/domain/bell-pipeline";
import {
  activeBellScan,
  bellsForEasternDate,
  BELL_SCAN_CADENCE_LABEL,
  BELL_SESSIONS,
  dueBellScan,
  filedOfferingWindow,
  offeringAgeStamp,
  offeringVisibility,
  offeringWindow,
  presentOffering,
  relayShouldYieldToScan,
  SCANS_ON_WEEKENDS_AND_HOLIDAYS,
} from "@/domain/bell-scans";
import { chiefPassFiling } from "@/domain/career-filing";
import { HOUSE_RESEARCH_STAKE_USD, housePositionSizing } from "@/domain/house-sizing";
import { learningGateProblem, learningRecord, nextLearningVersion } from "@/domain/learning-records";
import { buildPersonaGrowth } from "@/domain/persona-benchmarks";
import { closedTradeLearningBody, cycleVerdictLearningBody, learningForRole } from "@/domain/learning-records";
import { personaEvidenceFromCycle } from "@/domain/persona-benchmarks";
import { advisorAfterBell, factCheckIndependentPrice, factCheckerOnDisagreement, forceAnalystVerdict, qcGatesOffering, qcVerdict, routeImprovement } from "@/domain/pipeline-roles";
import { thinkTankCycleSlot } from "@/domain/muse-qc";

describe("bell-anchored scans", () => {
  it("describes the same two sessions used by the scheduler", () => {
    expect(BELL_SCAN_CADENCE_LABEL).toBe("2 daily market scans: London and New York.");
    expect(bellsForEasternDate(2026, 12, 20).map((scan) => scan.session)).toEqual(BELL_SESSIONS);
  });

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
    const filedAt = "2026-12-14T07:50:00.000Z";
    const filed = filedOfferingWindow(filedAt, "london", "2026-12-14T08:00:00.000Z");
    expect(offeringVisibility(Date.parse(filedAt), filed)).toBe("current");
    expect(offeringVisibility(Date.parse(filedAt), window)).toBe("archive");
    expect(offeringAgeStamp(filedAt, "2026-12-14T14:30:00.000Z")).toBe("6h 40m");
    expect(
      presentOffering(
        { presentation: "current", offeredAt: filedAt, timeframeEnd: "2026-12-14T14:30:00.000Z", archivedAt: null, ageStamp: null },
        Date.parse("2026-12-14T14:30:00.000Z"),
      ),
    ).toEqual({ presentation: "archive", ageStamp: "6h 40m" });
    expect(dueBellScan(Date.parse(filedAt))?.session).toBe("london");
    expect(dueBellScan(Date.parse("2026-12-14T12:00:00.000Z"))).toBeNull();
    expect(activeBellScan(Date.parse("2026-12-14T12:00:00.000Z")).session).toBe("london");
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
    expect(factCheckIndependentPrice({ recorded: 100, independent: null, independentSource: null }).action).toBe("unverified");
    expect(factCheckIndependentPrice({ recorded: 100, independent: 100.2, independentSource: "Coinbase" }).action).toBe("keep");
    expect(factCheckIndependentPrice({ recorded: 100, independent: 110, independentSource: "Coinbase Exchange BTC-USD ticker" })).toEqual({
      action: "correct",
      value: "110",
      source: "Coinbase Exchange BTC-USD ticker",
      correctedPrice: 110,
    });
    expect(qcGatesOffering({ fact: "unverified", sameSourceBlocked: false, qcPassed: true })).toEqual({ verdict: "fail" });
    expect(qcGatesOffering({ fact: "correct", sameSourceBlocked: false, qcPassed: true })).toEqual({ verdict: "pass" });
    expect(qcGatesOffering({ fact: "keep", sameSourceBlocked: false, qcPassed: false })).toEqual({ verdict: "fail" });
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
    const schedule = readFileSync(new URL("../../../drizzle/migrations/0079_offering_age_and_bell_schedule.sql", import.meta.url), "utf8");
    expect(schedule).toContain("ADD COLUMN IF NOT EXISTS age_stamp text");
    expect(schedule).toContain("cron.unschedule('temp-agency-chief-of-staff-relay')");
    expect(schedule).toContain("'20,50 6,7,13,14 * * *'");
    expect(schedule).not.toContain("0 0,6,12,18 * * *");
    expect(journal).toContain("0071_trade_ideas_and_scan_run_attempts");
    expect(journal).toContain("0079_offering_age_and_bell_schedule");
    expect(journal).toContain("0078_think_tank_cycle_report_notifications");
    expect(journal).toContain("0074_optitrade_signal_intake");
    expect(journal).not.toContain("0075_offering_age_and_bell_schedule");
    expect(journal).not.toContain("0074_offering_age_and_bell_schedule");
    expect(journal).not.toContain("0071_offering_age_and_bell_schedule");
    const entries = JSON.parse(journal).entries as { idx: number; when: number; tag: string }[];
    const latestApplied = entries.find((entry) => entry.tag === "0078_think_tank_cycle_report_notifications");
    const offering = entries.find((entry) => entry.tag === "0079_offering_age_and_bell_schedule");
    expect(latestApplied?.idx).toBe(78);
    expect(offering?.idx).toBe(79);
    expect(offering?.when).toBeGreaterThan(latestApplied?.when ?? 0);
    const relay = readFileSync(new URL("../../routes/api/public/cron/chief-of-staff-relay.ts", import.meta.url), "utf8");
    const bellRoute = readFileSync(new URL("../../routes/api/public/cron/bell-scans.ts", import.meta.url), "utf8");
    expect(relay).toContain("wakeBellScan");
    expect(bellRoute).toContain("wakeBellScan");
    expect(relay).not.toContain("runThinkTankCycleIfDue");
    expect(bellRoute).not.toContain("runThinkTankCycleIfDue");
    const merged = mergeOfferingAmendment(
      { rationale: "Public marks.", presentations: [{ mode: "paper" }], payload: { asset: "BTC" } },
      { version: 1, note: "Tighten the stop", at: "2026-12-14T08:00:00.000Z", role: "chief_of_staff" },
    );
    expect(merged["rationale"]).toBe("Public marks.");
    expect(merged["presentations"]).toEqual([{ mode: "paper" }]);
    expect(merged["payload"]).toEqual({ asset: "BTC" });
    const again = mergeOfferingAmendment(merged, { version: 2, note: "Leave the target", at: "2026-12-14T09:00:00.000Z", role: "chief_of_staff" });
    expect(again["amendments"]).toHaveLength(2);
    expect(again["rationale"]).toBe("Public marks.");
    const quiet = assembleBellStages("2026-12-14T07:51:00.000Z", emptyScanFacts());
    expect(quiet.chiefPass).toBe(false);
    expect(quiet.stages.research.status).toBe("pending");
    expect(quiet.stages.chief_of_staff.status).not.toBe("completed");
    expect(quiet.stages.fact_check.completed_at).toBeNull();
    const setup: ClearedSetup = {
      findingKey: "top20:BTC",
      title: "BTC long",
      rationale: "Cleared.",
      asset: "BTC",
      pair: "XBTUSD",
      price: 100,
      stop: 96,
      target: 110,
    };
    const passed = assembleBellStages("2026-12-14T07:51:00.000Z", {
      ...emptyScanFacts(),
      researchRan: true,
      pairsRead: 1,
      factChecked: 1,
      qcChecked: 1,
      cleared: [setup],
    });
    expect(passed.chiefPass).toBe(true);
    expect(passed.stages.chief_of_staff.status).toBe("completed");
    expect(passed.stages.chief_of_staff.summary).toContain("Chief pass");
    expect(passed.stages.senior_technical_analyst_1.status).toBe("completed");
    expect(passed.stages.muse.status).toBe("not_applicable");
    expect(passed.stages.muse.completed_at).toBeNull();
    const evidence = personaEvidenceFromCycle(
      {
        researchRan: true,
        setupCleared: true,
        sizingApplied: true,
        chiefPassed: true,
        onTime: true,
        factRan: true,
        analystReviewed: true,
        qcRan: true,
        closedTradeSeen: false,
      },
      "2026-12-14T07:51:00.000Z",
    );
    expect(evidence.map((row) => row.axis)).toEqual(["A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9"]);
    expect(personaEvidenceFromCycle(
      { researchRan: false, setupCleared: false, sizingApplied: false, chiefPassed: false, onTime: false, factRan: false, analystReviewed: false, qcRan: false, closedTradeSeen: false },
      "2026-12-14T07:51:00.000Z",
    )).toEqual([]);
    const learned = learningForRole(
      [
        learningRecord({ role: "qc", layer: "cycle", version: 2, body: "qc" }),
        learningRecord({ role: "chief_of_staff", layer: "cycle", version: 2, body: "later" }),
        learningRecord({ role: "chief_of_staff", layer: "durable", version: 1, body: "earlier" }),
      ],
      "chief_of_staff",
    );
    expect(learned.map((row) => row.version)).toEqual([1, 2]);
    expect(closedTradeLearningBody([])).toBeNull();
    expect(closedTradeLearningBody([{ mode: "paper", realisedUsd: 1.5 }, { mode: "live", realisedUsd: -2 }])).toContain("Paper count 1");
    expect(cycleVerdictLearningBody({ slotKey: "london@2026-12-14T08:00:00.000Z", chiefPass: false, cleared: 0, qcFailed: 2 })).toContain("no pass");
    const outcomes = readFileSync(new URL("../../lib/learning-outcomes.server.ts", import.meta.url), "utf8");
    expect(outcomes).toContain('eq("status", "closed")');
    expect(outcomes).toContain("order(\"closed_at\"");
    expect(outcomes).not.toContain("positions.server");
    expect(outcomes).not.toContain("placeSpotOrder");
    expect(outcomes).not.toContain("user_id");
    const scan = readFileSync(new URL("../../lib/market-conditions.server.ts", import.meta.url), "utf8");
    expect(scan).not.toContain("recordBellOffering");
    const cycle = readFileSync(new URL("../../lib/think-tank-cycle.server.ts", import.meta.url), "utf8");
    expect(cycle).toContain("recordBellOffering");
    expect(cycle).toContain("dueBell");
    expect(cycle).toContain("outside_window");
    expect(cycle).toContain("resume");
    expect(cycle).toContain("chiefPass");
    expect(cycle).not.toContain("dueBellScan");
  });
});

describe("reports shown per session", () => {
  it("shows only the two most recent reports of a session, newest first", async () => {
    const { latestBellReports } = await import("@/domain/bell-scans");
    const cycles = [
      { slotKey: "london@2026-12-18", scheduledFor: "2026-12-18T07:50:00Z" },
      { slotKey: "new_york@2026-12-20", scheduledFor: "2026-12-20T14:20:00Z" },
      { slotKey: "london@2026-12-20", scheduledFor: "2026-12-20T07:50:00Z" },
      { slotKey: "4h@2026-12-20", scheduledFor: "2026-12-20T08:10:00Z" },
      { slotKey: "london@2026-12-19", scheduledFor: "2026-12-19T07:50:00Z" },
    ];
    expect(latestBellReports(cycles, "london").map((c) => c.slotKey)).toEqual(["london@2026-12-20", "london@2026-12-19"]);
    expect(latestBellReports(cycles, "new_york").map((c) => c.slotKey)).toEqual(["new_york@2026-12-20"]);
  });
});
