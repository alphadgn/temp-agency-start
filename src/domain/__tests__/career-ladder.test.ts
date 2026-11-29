import { describe, expect, it } from "vitest";

import { TRAINING_MODULES } from "../jobs";
import { evaluatePromotion, foldCareer } from "../career";
import {
  CAREER_PAPER_MANDATE,
  COMPETENCY_IDS,
  COMPETENCY_MINIMUMS,
  EMPTY_EVIDENCE,
  RANK_KPI_WEIGHTS,
  SENIOR_TRADER_KPI,
  TRAINING_MODULE_COUNT,
  buildScorecard,
  careerDeskAccess,
  careerPaperOrderAllowed,
  careerPromotionGates,
  competencyScores,
  consensusBypassesRank,
  nextCareerRank,
  performanceBand,
  promotionAllowed,
  promotionClearsFreeze,
  seniorScorecardExample,
  seniorScorecardFromEvidence,
  swarmAllows,
  swarmPaperExecutorProblem,
} from "../career-ladder";
import { RANK_ORDER, type EmploymentEvent, type Rank } from "../events";
import { PROBATION, trainingStep, type PaperMarket } from "../auto-training";

const ranks: readonly Rank[] = ["intern", "analyst", "junior_trader", "trader", "senior_trader", "floor_trader"];

describe("career ladder ranks", () => {
  it("keeps the six ranks in order and stops at Floor Trader", () => {
    expect(RANK_ORDER).toEqual(ranks);
    expect(nextCareerRank("intern")).toBe("analyst");
    expect(nextCareerRank("senior_trader")).toBe("floor_trader");
    expect(nextCareerRank("floor_trader")).toBeNull();
    expect(TRAINING_MODULE_COUNT).toBe(TRAINING_MODULES.length);
  });

  it("refuses a self-assessed competency score", () => {
    expect(() => competencyScores(EMPTY_EVIDENCE, { selfScore: 5 })).toThrow(/not self-assessed/);
    expect(competencyScores(EMPTY_EVIDENCE).market).toBeNull();
  });
});

describe("promotion gates", () => {
  it("does not promote on XP or on paper profit alone", () => {
    const rich = foldCareer(1, [
      hired(1),
      { id: "w", at: 2, tempId: 1, type: "work_unit", desk: "training", summary: "repeat", xp: { amount: 5000, reason: "logged", skill: "research" } },
      { id: "m", at: 3, tempId: 1, type: "financial_result", positionId: "p", market: "BTC", outcome: null, shares: 1, costCents: 100, markCents: 500, settled: true, mode: "paper" },
    ]);
    expect(rich.xp).toBeGreaterThan(120);
    expect(evaluatePromotion(rich).promotable).toBe(false);
    expect(promotionAllowed(false, 5)).toBe(false);
    expect(promotionClearsFreeze()).toBe(false);
  });

  it("counts a duplicate work id once", () => {
    const unit = { id: "same", at: 2, tempId: 1, type: "work_unit" as const, desk: "training" as const, summary: "once", xp: { amount: 40, reason: "logged", skill: "research" as const } };
    const career = foldCareer(1, [hired(1), unit, { ...unit, at: 3 }]);
    expect(career.xp).toBe(40);
    expect(career.unitsOfWork).toBe(1);
  });

  it("blocks promotion on a risk freeze and a missing competency", () => {
    const career = foldCareer(1, [
      hired(1),
      { id: "g", at: 2, tempId: 1, type: "governance", mark: "risk_freeze", ref: "mandate", note: "breach" },
    ]);
    const verdict = evaluatePromotion(career);
    expect(verdict.promotable).toBe(false);
    expect(verdict.requirements.find((row) => row.label === "Risk freeze")?.met).toBe(false);
    expect(careerPromotionGates("intern", career.evidence).some((row) => row.label === "Market Expertise" && !row.met)).toBe(true);
  });

  it("promotes an intern only after the existing training record clears the new gates", () => {
    const events: EmploymentEvent[] = [hired(7, 0)];
    const board = markets(20);
    let n = 0;
    const id = () => `id-${n++}`;
    trainingStep(7, events, 0, board, id);
    events.push(...trainingStep(7, events, 0, board, id).events);
    const end = TRAINING_MODULES.reduce((sum, module) => sum + module.minutes, 0) * 60_000 + 30 * 60_000;
    for (let t = 15 * 60_000; t <= end; t += 15 * 60_000) {
      const step = trainingStep(7, events, t, board, id);
      events.push(...step.events);
      if (step.promotedTo) break;
    }
    expect(foldCareer(7, events).rank).toBe("analyst");
    expect(events.filter((event) => event.type === "decision")).toHaveLength(PROBATION.decisionsRequired);
  });
});

describe("paper rank and swarm", () => {
  it("starts autonomous paper orders at Junior Trader and keeps them bounded", () => {
    expect(careerPaperOrderAllowed("intern")).toBe(false);
    expect(careerPaperOrderAllowed("analyst")).toBe(false);
    expect(careerPaperOrderAllowed("junior_trader")).toBe(true);
    expect(careerPaperOrderAllowed("floor_trader")).toBe(true);
    expect(CAREER_PAPER_MANDATE.intern).toBeNull();
    expect(CAREER_PAPER_MANDATE.floor_trader?.maxStakeUsd).toBeLessThan(10_000);
    expect(careerDeskAccess("analyst", "research_ii")).toBe("research_only");
    expect(careerDeskAccess("intern", "copilot")).toBe("locked");
    expect(careerDeskAccess("junior_trader", "research_ii")).toBe("paper");
    expect(careerDeskAccess("floor_trader", "floor")).toBe("leadership");
    expect(careerDeskAccess("senior_trader", "floor")).toBe("locked");
  });

  it("does not let the swarm raise a rank or paper-execute an Analyst", () => {
    expect(swarmAllows("analyst", "research")).toBe(true);
    expect(swarmAllows("analyst", "paper_execute")).toBe(false);
    expect(swarmAllows("junior_trader", "paper_execute")).toBe(true);
    expect(swarmAllows("floor_trader", "grant_rank")).toBe(false);
    expect(swarmAllows("floor_trader", "award_xp")).toBe(false);
    expect(swarmPaperExecutorProblem("analyst")).toMatch(/cannot paper-execute/);
    expect(consensusBypassesRank()).toBe(false);
  });
});

describe("Senior Trader scorecard", () => {
  it("derives the worked example from the configured weights", () => {
    const card = seniorScorecardExample();
    expect(card.example).toBe(true);
    expect(card.complete).toBe(true);
    expect(card.lines.map((row) => row.contribution)).toEqual([1.2, 1, 0.45, 0.4, 0.3, 0.5]);
    expect(card.total).toBe(3.85);
    expect(card.band).toBe("Exceeds Expectations");
    expect(SENIOR_TRADER_KPI.reduce((sum, row) => sum + row.weight, 0)).toBeCloseTo(1);
  });

  it("bands the boundaries and leaves a missing category unscored", () => {
    expect(performanceBand(4.5)).toBe("Exceptional");
    expect(performanceBand(4.49)).toBe("Exceeds Expectations");
    expect(performanceBand(3.75)).toBe("Exceeds Expectations");
    expect(performanceBand(3.74)).toBe("Meets Expectations");
    expect(performanceBand(3)).toBe("Meets Expectations");
    expect(performanceBand(2.99)).toBe("Below Expectations");
    expect(performanceBand(2)).toBe("Below Expectations");
    expect(performanceBand(1.99)).toBe("Unsatisfactory");
    const partial = buildScorecard(SENIOR_TRADER_KPI, { trading: null, risk: 4, execution: 3, strategy: 4, leadership: 3, compliance: 5 });
    expect(partial.complete).toBe(false);
    expect(partial.total).toBeNull();
    expect(seniorScorecardFromEvidence(EMPTY_EVIDENCE, null).complete).toBe(false);
    for (const rank of ranks) {
      expect(RANK_KPI_WEIGHTS[rank].reduce((sum, row) => sum + row.weight, 0)).toBeCloseTo(1);
    }
  });

  it("does not let the scorecard override a failed gate", () => {
    expect(promotionAllowed(false, seniorScorecardExample().total)).toBe(false);
    expect(COMPETENCY_IDS).toHaveLength(9);
    expect(COMPETENCY_MINIMUMS.intern.integrity).toBe(3);
    expect(COMPETENCY_MINIMUMS.floor_trader.risk).toBe(5);
  });
});

function hired(tempId: number, at = 1): EmploymentEvent {
  return { id: `h-${tempId}`, at, tempId, type: "hired", startingRank: "intern", note: "test" };
}

function markets(count: number): PaperMarket[] {
  return Array.from({ length: count }, (_, i) => ({
    question: `Will BTC be above ${100 + i}k?`,
    venueYesCents: 50,
    modelYesCents: 50 + (i % 3) * 5,
    outcome: "yes" as const,
    edgePoints: (i % 3) * 5,
    edgeFloorPoints: 6,
    actionable: i % 3 === 2,
  }));
}
