/**
 * Think Tank stage runner. Researcher, Fact Checker, QC, Chief of Staff and
 * Senior Technical Analyst 1 each record a verdict. The Senior Technical
 * Advisor stage closes with no improvement when none was supplied. A stalled
 * stage is forced to a verdict. Nothing here places an order.
 */
import type { StageMap } from "@/domain/muse-qc";
import { emptyStages, forceStageVerdict, stageRecord } from "@/domain/muse-qc";
import { STOP_NOISE_ATR_MULTIPLE } from "@/domain/researcher-standard";

export interface RawSetup {
  readonly findingKey: string;
  readonly asset: string;
  readonly title: string;
  readonly timeframe: string;
  readonly candidate: boolean;
  readonly researcherVerdict: "pass" | "fail" | null;
  readonly price: number | null;
  readonly independentPrice: number | null;
  readonly independentSource: string | null;
  readonly entry: string | null;
  readonly stop: number | null;
  readonly invalidation: number | null;
  readonly target: number | null;
  readonly rewardRisk: string | null;
  readonly thesis: string | null;
  readonly positionSizing: string | null;
  readonly scenarios: string | null;
  readonly confluenceScore: number | null;
  readonly higherTimeframeAgrees: boolean | null;
  readonly atr: number | null;
  readonly rationale: string;
  readonly payload: unknown;
}

export interface CorrectedField {
  readonly field: string;
  readonly value: string;
  readonly source: string;
}

export interface JudgedSetup {
  readonly findingKey: string;
  readonly asset: string;
  readonly title: string;
  readonly timeframe: string;
  readonly researcher: "pass" | "fail" | "no_setup";
  readonly fact: "verified" | "corrected" | "unverified" | "dropped" | "fail";
  readonly qc: "pass" | "fail" | "not_applicable";
  readonly chief: "pass" | "fail" | "not_applicable";
  readonly analystRoute: "advisor" | "none";
  readonly advisorRoute: "chief" | "delete_copy";
  readonly corrected: CorrectedField | null;
  readonly rationale: string;
  readonly payload: unknown;
}

export interface FilingIntent {
  readonly findingKey: string;
  readonly title: string;
  readonly rationale: string;
  readonly payload: unknown;
  readonly timeframe: string;
  readonly books: readonly ["paper", "live"];
}

export interface PipelineRun {
  readonly stages: StageMap;
  readonly setups: readonly JudgedSetup[];
  readonly filings: readonly FilingIntent[];
  readonly passed: number;
  readonly failed: number;
}

function missionMissing(setup: RawSetup): string | null {
  if (!setup.entry) return "entry trigger";
  if (setup.invalidation === null && setup.stop === null) return "invalidation";
  if (setup.stop === null) return "stop";
  if (setup.target === null) return "target";
  if (!setup.rewardRisk) return "reward to risk";
  if (!setup.thesis) return "thesis";
  if (!setup.positionSizing) return "position sizing";
  if (!setup.scenarios) return "scenarios";
  return null;
}

function ratioAtLeastTwo(text: string | null): boolean {
  if (!text) return false;
  const matches = text.match(/-?\d+(?:\.\d+)?/g) ?? [];
  return matches.some((part) => {
    const value = Number(part);
    return Number.isFinite(value) && value >= 2;
  });
}

function factCheck(setup: RawSetup): { fact: JudgedSetup["fact"]; corrected: CorrectedField | null; reason: string } {
  if (!setup.findingKey.trim() || !setup.asset.trim()) {
    return { fact: "dropped", corrected: null, reason: "The packet or its evidence is missing." };
  }
  if (!setup.candidate || setup.researcherVerdict === null) {
    return { fact: "unverified", corrected: null, reason: "No qualifying setup." };
  }
  const missing = missionMissing(setup);
  if (missing) return { fact: "fail", corrected: null, reason: `Mission bar failed: ${missing} is missing.` };
  if (setup.independentPrice === null || !setup.independentSource) {
    return { fact: "unverified", corrected: null, reason: "No independent source. The numbers are unverified." };
  }
  if (setup.price === null) return { fact: "fail", corrected: null, reason: "The verified price is missing." };
  if (setup.independentPrice !== setup.price) {
    return {
      fact: "corrected",
      corrected: {
        field: "price",
        value: String(setup.independentPrice),
        source: setup.independentSource,
      },
      reason: `Price corrected from ${setup.price} to ${setup.independentPrice}. Source: ${setup.independentSource}.`,
    };
  }
  return { fact: "verified", corrected: null, reason: `Price matches ${setup.independentSource}.` };
}

function priceThroughInvalidation(price: number, setup: RawSetup): boolean {
  const level = setup.invalidation ?? setup.stop;
  if (level === null || setup.target === null) return false;
  if (setup.target > price) return price <= level;
  if (setup.target < price) return price >= level;
  return false;
}

function qcBlocks(setup: RawSetup, price: number | null): string | null {
  if (setup.target === null) return "missing target";
  if (setup.confluenceScore === 0) return "zero confluence";
  if (setup.higherTimeframeAgrees === false) return "against the higher-timeframe trend without confirmation";
  if (price !== null && priceThroughInvalidation(price, setup)) return "price through invalidation";
  if (price !== null && setup.stop !== null && setup.atr !== null && Math.abs(price - setup.stop) < setup.atr * STOP_NOISE_ATR_MULTIPLE) {
    return "stop inside the noise";
  }
  if (!ratioAtLeastTwo(setup.rewardRisk)) return "reward to risk is under 2:1 after costs";
  return null;
}

function judgeOne(setup: RawSetup): JudgedSetup {
  const researcher: JudgedSetup["researcher"] = !setup.candidate || setup.researcherVerdict === null
    ? "no_setup"
    : setup.researcherVerdict;
  const fact = factCheck(setup);
  const price = fact.corrected ? Number(fact.corrected.value) : setup.price;
  let qc: JudgedSetup["qc"] = "not_applicable";
  let chief: JudgedSetup["chief"] = "not_applicable";
  if (researcher === "no_setup") {
    qc = "not_applicable";
    chief = "not_applicable";
  } else if (fact.fact === "dropped" || fact.fact === "fail") {
    qc = "fail";
    chief = "fail";
  } else {
    const block = qcBlocks(setup, Number.isFinite(price) ? price : null);
    qc = block ? "fail" : "pass";
    chief = researcher === "pass" && qc === "pass" ? "pass" : "fail";
  }
  const analystRoute = chief === "pass" ? "advisor" : "none";
  return {
    findingKey: setup.findingKey,
    asset: setup.asset,
    title: setup.title,
    timeframe: setup.timeframe,
    researcher,
    fact: fact.fact,
    qc,
    chief,
    analystRoute,
    advisorRoute: "delete_copy",
    corrected: fact.corrected,
    rationale: setup.rationale || fact.reason,
    payload: setup.payload,
  };
}

function count(setups: readonly JudgedSetup[], stage: "researcher" | "qc" | "chief", value: string): number {
  return setups.filter((setup) => setup[stage] === value).length;
}

export function executePipeline(input: { readonly at: string; readonly marketFailed: boolean; readonly setups: readonly RawSetup[] }): PipelineRun {
  const at = input.at;
  if (input.marketFailed) {
    const stages = emptyStages();
    stages.research = stageRecord("failed", at, "The research read failed. Forced verdict: no setup stays undecided.");
    stages.fact_check = stageRecord("failed", at, "Fact Checker did not receive a packet.");
    stages.qc = stageRecord("failed", at, "QC has no verified setup to judge.");
    stages.chief_of_staff = stageRecord("failed", at, "Chief of Staff recorded a failed cycle.");
    stages.senior_technical_analyst_1 = stageRecord("not_applicable", at, "Senior Technical Analyst 1 had no Chief pass.");
    stages.muse = stageRecord("not_applicable", at, "No Senior Technical Advisor copy.");
    return { stages, setups: [], filings: [], passed: 0, failed: 0 };
  }
  const setups = input.setups.map(judgeOne);
  const passed = count(setups, "chief", "pass");
  const failed = setups.filter((setup) => setup.researcher !== "no_setup" && setup.chief === "fail").length;
  const stages = emptyStages();
  stages.research = stageRecord(
    "completed",
    at,
    `Researcher finished. ${count(setups, "researcher", "pass")} pass, ${count(setups, "researcher", "fail")} fail, ${count(setups, "researcher", "no_setup")} with no setup.`,
    { pass: count(setups, "researcher", "pass"), fail: count(setups, "researcher", "fail") },
  );
  stages.fact_check = stageRecord(
    "completed",
    at,
    "Fact Checker judged the mission bar and labelled each number verified, corrected, or unverified. A wrong present value is corrected here. There is no send-back.",
    { corrected: setups.filter((setup) => setup.fact === "corrected").length },
  );
  stages.qc = stageRecord(
    "completed",
    at,
    `QC recorded ${count(setups, "qc", "pass")} pass and ${count(setups, "qc", "fail")} fail. QC does not correct a value.`,
    { pass: count(setups, "qc", "pass"), fail: count(setups, "qc", "fail") },
  );
  stages.chief_of_staff = stageRecord(
    "completed",
    at,
    `Chief of Staff recorded ${passed} pass and ${failed} fail. A pass files for paper and live presentation at once.`,
    { pass: passed, fail: failed },
  );
  stages.senior_technical_analyst_1 = stageRecord(
    passed > 0 ? "completed" : "not_applicable",
    at,
    passed > 0
      ? "Senior Technical Analyst 1 reviewed the Chief pass. Improvements route only to the Senior Technical Advisor."
      : "Senior Technical Analyst 1 had no Chief pass.",
    { route: passed > 0 ? "advisor" : "none" },
  );
  stages.muse = stageRecord(
    "completed",
    at,
    "No improvement from the Senior Technical Advisor. The copy is deleted. An improvement would return only to the Chief of Staff.",
    { route: "delete_copy" },
  );
  for (const id of Object.keys(stages) as (keyof StageMap)[]) stages[id] = forceStageVerdict(stages[id], at);
  const filings: FilingIntent[] = setups
    .filter((setup) => setup.chief === "pass")
    .map((setup) => ({
      findingKey: setup.findingKey,
      title: setup.title,
      rationale: setup.rationale,
      payload: setup.payload,
      timeframe: setup.timeframe || "4h",
      books: ["paper", "live"] as const,
    }));
  return { stages, setups, filings, passed, failed };
}

export function offerPlacement(input: {
  readonly presentedAtMs: number;
  readonly nowMs: number;
  readonly timeframe: string;
  readonly superseded: boolean;
}): "current" | "archive" | "historical" {
  const window = timeframeWindowMs(input.timeframe);
  if (window !== null && input.nowMs >= input.presentedAtMs + window) return "historical";
  if (input.superseded) return "archive";
  return "current";
}

export function timeframeWindowMs(timeframe: string): number | null {
  const match = /^(\d+)(m|h|d)$/.exec(timeframe.trim());
  if (!match) return null;
  const count = Number(match[1]);
  const unit = match[2] === "m" ? 60_000 : match[2] === "h" ? 3_600_000 : 86_400_000;
  return count * unit;
}

export function ageStamp(presentedAtIso: string, nowMs: number): string {
  const start = Date.parse(presentedAtIso);
  if (!Number.isFinite(start)) return "age unknown";
  const minutes = Math.max(0, Math.floor((nowMs - start) / 60_000));
  return `${minutes} minutes`;
}
