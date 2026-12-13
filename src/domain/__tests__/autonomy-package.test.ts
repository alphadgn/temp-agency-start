import { describe, expect, it } from "vitest";

import { easternWall, listenerMayWake, pipelineMayRun, reviewFitsBeforeBell, zonedToUtc } from "@/domain/bell-scans";
import { HOUSE_STAKE_USD, housePositionSizing } from "@/domain/house-sizing";
import { learningFromClosedTrade, learningFromCycle, nextLearningVersion, retrieveForRole, versionHistory } from "@/domain/learning-memory";
import { ageLabel, offerPresentation, rollPresentations } from "@/domain/offered-strategy";
import { personaGrowthChart } from "@/domain/persona-benchmark";
import { chiefAppliesAmendment, factCheckOutcome, forceInAppVerdicts, qcStageVerdict, routeImprovement } from "@/domain/pipeline-run";
import { REAL_STAKE_USD } from "@/domain/paper-tournament";
import { emptyStages } from "@/domain/muse-qc";
import { RULE_BOOK_SLOTS } from "@/domain/researcher-standard";
import { ADVISOR_RULEBOOK, ANALYST_1_RULEBOOK, CHIEF_OF_STAFF_RULEBOOK, ruleBookBody } from "@/domain/rule-book-copy";

describe("bell-anchored scans", () => {
  it("starts 10 minutes before the London and New York bells in Eastern time", () => {
    const winterLondon = zonedToUtc(2026, 1, 15, 8, 0, "Europe/London");
    expect(easternWall(winterLondon)).toBe("2026-01-15 03:00");
    expect(easternWall(winterLondon - 10 * 60 * 1000)).toBe("2026-01-15 02:50");
    const summerLondon = zonedToUtc(2026, 7, 15, 8, 0, "Europe/London");
    expect(easternWall(summerLondon)).toBe("2026-07-15 03:00");
    const ny = zonedToUtc(2026, 1, 15, 9, 30, "America/New_York");
    expect(easternWall(ny)).toBe("2026-01-15 09:30");
    expect(easternWall(ny - 10 * 60 * 1000)).toBe("2026-01-15 09:20");
    expect(reviewFitsBeforeBell()).toBe(true);
  });

  it("starts 10 minutes before the London open during the clock-change weeks", () => {
    const march = zonedToUtc(2026, 3, 16, 8, 0, "Europe/London");
    expect(easternWall(march)).toBe("2026-03-16 04:00");
    expect(easternWall(march - 10 * 60 * 1000)).toBe("2026-03-16 03:50");
    const october = zonedToUtc(2026, 10, 28, 8, 0, "Europe/London");
    expect(easternWall(october)).toBe("2026-10-28 04:00");
    expect(easternWall(october - 10 * 60 * 1000)).toBe("2026-10-28 03:50");
  });

  it("wakes the listener before the scan and never during it", () => {
    const start = Date.parse("2026-11-07T07:50:00.000Z");
    expect(pipelineMayRun(start)).toBe(true);
    expect(listenerMayWake(start)).toBe(false);
    expect(listenerMayWake(start - 5 * 60 * 1000)).toBe(true);
    expect(pipelineMayRun(start - 5 * 60 * 1000)).toBe(false);
    expect(pipelineMayRun(Date.parse("2026-11-07T12:00:00.000Z"))).toBe(false);
  });
});

describe("pipeline routing", () => {
  it("corrects a wrong number and does not send it back", () => {
    const corrected = factCheckOutcome({
      packetPresent: true,
      claimed: "1",
      independent: { value: "2", source: "Kraken public ticker" },
      missionBarPass: true,
    });
    expect(corrected.verdict).toBe("pass");
    expect(corrected.correction).toEqual({ field: "reading", correctedValue: "2", source: "Kraken public ticker" });
    expect(corrected.summary).not.toMatch(/send-back/i);
    expect(factCheckOutcome({ packetPresent: false, claimed: null, independent: null, missionBarPass: false }).status).toBe("blocked");
  });

  it("fails a broken gate without correcting it, and routes improvements up", () => {
    expect(qcStageVerdict({ rulesPass: false, brokenGate: true }).verdict).toBe("fail");
    expect(qcStageVerdict({ rulesPass: false, brokenGate: true }).summary).toMatch(/did not correct/);
    expect(routeImprovement("senior_technical_analyst_1", "Widen the stop")).toEqual({
      from: "senior_technical_analyst_1",
      to: "muse",
      note: "Widen the stop",
    });
    expect(routeImprovement("muse", "Widen the stop")).toEqual({
      from: "muse",
      to: "chief_of_staff",
      note: "Widen the stop",
    });
    expect(routeImprovement("muse", "  ")).toEqual({ action: "delete_copy" });
    expect(chiefAppliesAmendment({ note: "Widen the stop", chiefPass: true }).amendment).toMatchObject({
      armed: false,
      placesOrders: false,
    });
    expect(chiefAppliesAmendment({ note: "Widen the stop", chiefPass: false }).applied).toBe(false);
  });

  it("forces a stalled in-app stage to a verdict", () => {
    const stages = emptyStages();
    const forced = forceInAppVerdicts(stages, "2026-12-13T08:00:00.000Z");
    expect(forced.research.status).toBe("failed");
    expect(forced.senior_technical_analyst_1.status).toBe("failed");
    expect(forced.muse.status).toBe("pending");
  });
});

describe("offering, persona chart, and learning", () => {
  it("files the house stake and rolls the previous offer off the current view", () => {
    expect(HOUSE_STAKE_USD).toBe(REAL_STAKE_USD);
    expect(housePositionSizing()).toContain(`$${HOUSE_STAKE_USD}`);
    const first = offerPresentation({
      findingKey: "top20:BTC",
      title: "BTC 4h",
      timeframeMinutes: 240,
      bellAt: "2026-12-13T08:00:00.000Z",
      offeredAt: "2026-12-13T08:00:00.000Z",
      nowMs: Date.parse("2026-12-13T08:00:00.000Z"),
    });
    expect(first).toMatchObject({ disposition: "current", armed: false, placesOrders: false, paperFiled: true, livePresentation: true });
    const next = offerPresentation({
      ...first,
      findingKey: "top20:ETH",
      offeredAt: "2026-12-13T09:00:00.000Z",
      bellAt: "2026-12-13T09:00:00.000Z",
      nowMs: Date.parse("2026-12-13T09:00:00.000Z"),
    });
    const rolled = rollPresentations([first], next, Date.parse("2026-12-13T09:00:00.000Z"));
    expect(rolled.find((row) => row.findingKey === "top20:BTC")?.disposition).toBe("archive");
    expect(rolled.find((row) => row.findingKey === "top20:ETH")?.disposition).toBe("current");
    const expired = offerPresentation({
      ...first,
      nowMs: Date.parse("2026-12-13T13:00:00.000Z"),
    });
    expect(expired.disposition).toBe("historical");
    expect(ageLabel(90 * 60 * 1000)).toBe("1h 30m");
  });

  it("shows four windows with no scores until evidence exists", () => {
    const empty = personaGrowthChart([], Date.parse("2026-12-13T00:00:00.000Z"));
    expect(empty.windows.map((window) => window.label)).toEqual(["7 days", "30 days", "6 months", "1 year"]);
    expect(empty.passMarks).toBeNull();
    expect(empty.weights).toBeNull();
    expect(empty.separateFromPromotionBenchmark).toBe(true);
    expect(empty.windows[0]?.axes.every((axis) => axis.score === null && axis.evidenceCount === 0)).toBe(true);
    const scored = personaGrowthChart(
      [{ axis: "A1", atMs: Date.parse("2026-12-12T00:00:00.000Z"), source: "cycle_verdict" }],
      Date.parse("2026-12-13T00:00:00.000Z"),
    );
    expect(scored.windows[0]?.axes.find((axis) => axis.id === "A1")).toMatchObject({ evidenceCount: 1, score: null });
  });

  it("versions learning by role and keeps gates out of the record", () => {
    const cycle = learningFromCycle({ id: "c1", role: "chief_of_staff", body: "Pass filed.", at: "2026-12-13T08:00:00.000Z" });
    const closed = learningFromClosedTrade({ id: "t1", role: "researcher", body: "Closed.", at: "2026-12-13T09:00:00.000Z" });
    expect(cycle?.layer).toBe("episodic");
    expect(closed?.source).toBe("closed_trade");
    const next = nextLearningVersion(cycle!, { id: "c2", body: "Amendment stored.", at: "2026-12-13T10:00:00.000Z" });
    expect(next).toMatchObject({ layer: "semantic", version: 2, supersedes: "c1" });
    const history = versionHistory([cycle!, next!], "c2");
    expect(history.map((row) => row.id)).toEqual(["c1", "c2"]);
    expect(retrieveForRole([cycle!, closed!], "researcher", "episodic")).toEqual([closed]);
  });

  it("writes every rule book in order and names the two senior roles", () => {
    expect(RULE_BOOK_SLOTS.map((slot) => slot.title)).toEqual([
      "Researcher",
      "Fact Checker",
      "QC",
      "Chief of Staff",
      "Senior Technical Analyst 1",
      "Senior Technical Advisor",
    ]);
    expect(RULE_BOOK_SLOTS.every((slot) => slot.written)).toBe(true);
    expect(ruleBookBody("chief_of_staff", "")).toBe(CHIEF_OF_STAFF_RULEBOOK);
    expect(CHIEF_OF_STAFF_RULEBOOK).toContain("he/him");
    expect(CHIEF_OF_STAFF_RULEBOOK.toLowerCase()).not.toContain("she");
    expect(ANALYST_1_RULEBOOK).toContain("Senior Technical Advisor only");
    expect(ADVISOR_RULEBOOK).toContain("Chief of Staff only");
  });
});
