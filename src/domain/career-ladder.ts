/**
 * Career ladder authority: competencies, promotion evidence, paper rank,
 * desk access for the career game, Think Tank limits, and the Senior Trader
 * KPI scorecard. Scores are folded from evidence. There is no self-score input.
 */
import { RANK_ORDER, RANK_TITLE, type Desk, type Rank } from "./events";

export const COMPETENCY_IDS = [
  "market",
  "execution",
  "risk",
  "strategy",
  "performance",
  "communication",
  "leadership",
  "integrity",
  "innovation",
] as const;

export type CompetencyId = (typeof COMPETENCY_IDS)[number];

export const COMPETENCY_NAME: Record<CompetencyId, string> = {
  market: "Market Expertise",
  execution: "Execution Excellence",
  risk: "Risk Intelligence",
  strategy: "Strategic Decision-Making",
  performance: "Profitability and Performance Ownership",
  communication: "Communication and Collaboration",
  leadership: "Leadership and Talent Development",
  integrity: "Integrity and Governance",
  innovation: "Innovation and Adaptability",
};

/** Minimum score to leave this rank. Absent means that competency is not a gate here. */
export const COMPETENCY_MINIMUMS: Record<Rank, Partial<Record<CompetencyId, number>>> = {
  intern: { market: 1, execution: 1, risk: 2, strategy: 1, communication: 1, integrity: 3, innovation: 1 },
  analyst: { market: 2, execution: 2, risk: 2, strategy: 2, communication: 2, integrity: 3, innovation: 2 },
  junior_trader: { market: 2, execution: 2, risk: 3, strategy: 2, performance: 2, communication: 2, integrity: 3, innovation: 2 },
  trader: { market: 3, execution: 3, risk: 3, strategy: 3, performance: 3, communication: 2, integrity: 3, innovation: 2 },
  senior_trader: { market: 4, execution: 4, risk: 4, strategy: 4, performance: 4, communication: 3, leadership: 3, integrity: 4, innovation: 3 },
  floor_trader: { market: 4, execution: 4, risk: 5, strategy: 5, performance: 4, communication: 4, leadership: 4, integrity: 5, innovation: 4 },
};

/** Matches the training catalogue. The career-ladder test checks the length. */
export const TRAINING_MODULE_COUNT = 6;
/** Closed paper fills required before a Junior Trader can be judged. One result is not a sample. */
export const MIN_PAPER_SAMPLE = 5;

export type FloorDesignation = "specialist" | "lead" | "manager";

export interface CareerEvidence {
  readonly trainingModules: number;
  readonly researchXp: number;
  readonly pricingXp: number;
  readonly riskXp: number;
  readonly executionXp: number;
  readonly decisions: number;
  readonly rationales: number;
  readonly citations: number;
  readonly sealed: number;
  readonly coverage: number | null;
  readonly drawdown: number | null;
  readonly turnover: number | null;
  /** Count of paper fills on the record. Dollars are not stored here. */
  readonly paperFills: number;
  readonly unresolvedViolations: number;
  readonly riskFrozen: boolean;
  readonly mentorship: number;
  readonly leadershipMarks: number;
  readonly strategyContributions: number;
  readonly floorQualifications: number;
  readonly teamContributions: number;
  readonly researchQuality: number;
  readonly designations: readonly FloorDesignation[];
}

export const EMPTY_EVIDENCE: CareerEvidence = {
  trainingModules: 0,
  researchXp: 0,
  pricingXp: 0,
  riskXp: 0,
  executionXp: 0,
  decisions: 0,
  rationales: 0,
  citations: 0,
  sealed: 0,
  coverage: null,
  drawdown: null,
  turnover: null,
  paperFills: 0,
  unresolvedViolations: 0,
  riskFrozen: false,
  mentorship: 0,
  leadershipMarks: 0,
  strategyContributions: 0,
  floorQualifications: 0,
  teamContributions: 0,
  researchQuality: 0,
  designations: [],
};

export interface CompetencyScore {
  readonly id: CompetencyId;
  readonly name: string;
  readonly score: number | null;
  readonly required: number | null;
  readonly met: boolean;
  readonly evidence: string;
  readonly explanation: string;
}

export interface GateLine {
  readonly label: string;
  readonly met: boolean;
  readonly detail: string;
  readonly required: string;
  readonly current: string;
  readonly evidence: string;
  readonly reason: string;
}

function ladder(units: number, floors: readonly [number, number, number, number, number]): number | null {
  if (!(units > 0)) return null;
  let score = 0;
  for (let i = 0; i < floors.length; i++) if (units >= floors[i]!) score = i + 1;
  return score === 0 ? null : score;
}

function integrityScore(evidence: CareerEvidence): number | null {
  const hasWork = evidence.trainingModules > 0 || evidence.decisions > 0 || evidence.sealed > 0;
  if (!hasWork && evidence.unresolvedViolations === 0) return null;
  if (evidence.unresolvedViolations > 0) return 1;
  const mandateOk = (evidence.drawdown === null || evidence.drawdown <= 1) && (evidence.turnover === null || evidence.turnover <= 1);
  const trained = evidence.trainingModules >= TRAINING_MODULE_COUNT;
  const covered = evidence.coverage !== null && evidence.coverage >= 0.8;
  if (trained && mandateOk && covered) {
    if (evidence.citations >= 2 && evidence.sealed >= 4) return 5;
    if (evidence.citations >= 1 && evidence.sealed >= 2) return 4;
    return 3;
  }
  return 2;
}

/** Evidence only. A self-score argument is refused and never read as a rating. */
export function competencyScores(evidence: CareerEvidence, extras?: { readonly selfScore?: unknown }): Record<CompetencyId, number | null> {
  if (extras && Object.prototype.hasOwnProperty.call(extras, "selfScore")) {
    throw new Error("Competency scores are not self-assessed.");
  }
  const risk = ladder(evidence.riskXp, [1, 55, 150, 250, 400]);
  return {
    market: ladder(evidence.researchXp + evidence.pricingXp, [1, 40, 90, 160, 280]),
    execution: ladder(evidence.executionXp, [1, 30, 80, 140, 240]),
    risk: evidence.drawdown !== null && evidence.drawdown > 1 ? (risk === null ? 1 : Math.min(risk, 1)) : risk,
    strategy: ladder(evidence.decisions, [1, 6, 12, 30, 60]),
    performance: ladder(evidence.paperFills, [1, MIN_PAPER_SAMPLE, 15, 30, 60]),
    communication: ladder(evidence.rationales + evidence.citations, [1, 6, 12, 24, 48]),
    leadership: ladder(evidence.mentorship + evidence.leadershipMarks, [1, 2, 4, 8, 12]),
    integrity: integrityScore(evidence),
    innovation: ladder(evidence.trainingModules + evidence.researchQuality + evidence.strategyContributions, [1, 2, 4, 6, 10]),
  };
}

export function competencyReport(rank: Rank, evidence: CareerEvidence): readonly CompetencyScore[] {
  const scores = competencyScores(evidence);
  const minimums = COMPETENCY_MINIMUMS[rank];
  return COMPETENCY_IDS.map((id) => {
    const required = minimums[id] ?? null;
    const score = scores[id];
    const met = required === null || (score !== null && score >= required);
    const evidenceText = score === null ? "no evidence" : `score ${score} from the record`;
    const explanation = required === null
      ? "Not a gate at this rank."
      : met
        ? `Meets the ${required} minimum.`
        : score === null
          ? `No evidence, so no score. The minimum is ${required}.`
          : `Score ${score} is under the ${required} minimum.`;
    return { id, name: COMPETENCY_NAME[id], score, required, met, evidence: evidenceText, explanation };
  });
}

function line(label: string, met: boolean, required: string, current: string, evidence: string, reason: string): GateLine {
  return { label, met, required, current, evidence, reason, detail: met ? current : `${current}. ${reason}` };
}

/**
 * Gates beyond XP, work, coverage and mandate. The minimums are the rank being
 * left. Floor Trader also has to clear the L6 competency floors: rank is not awarded on XP.
 */
export function careerPromotionGates(rank: Rank, evidence: CareerEvidence): readonly GateLine[] {
  if (rank === "floor_trader") return [];
  const report = competencyReport(rank, evidence);
  const gates: GateLine[] = report.filter((row) => row.required !== null).map((row) => line(
    row.name,
    row.met,
    String(row.required),
    row.score === null ? "no evidence" : String(row.score),
    row.evidence,
    row.explanation,
  ));
  gates.push(line(
    "Risk freeze",
    !evidence.riskFrozen,
    "clear",
    evidence.riskFrozen ? "frozen" : "clear",
    "mandate breach or a governance freeze on the record",
    "A risk freeze blocks promotion. Promotion does not clear it.",
  ));
  gates.push(line(
    "Governance",
    evidence.unresolvedViolations === 0,
    "0 unresolved",
    String(evidence.unresolvedViolations),
    "governance marks",
    "An unresolved violation blocks promotion.",
  ));
  if (rank === "intern") {
    gates.push(line(
      "Mandatory training",
      evidence.trainingModules >= TRAINING_MODULE_COUNT,
      String(TRAINING_MODULE_COUNT),
      String(evidence.trainingModules),
      "completed training modules",
      "Intern training has to be finished before Analyst.",
    ));
  }
  if (rank === "analyst") {
    const research = evidence.researchQuality >= 1 || evidence.researchXp >= 120;
    gates.push(line("Research quality", research, "marked research or 120 research xp", evidence.researchQuality >= 1 ? "marked" : `${evidence.researchXp} research xp`, "research skill and research-quality marks", "Analyst promotion needs research evidence."));
    gates.push(line("Market pricing", evidence.pricingXp > 0, "pricing work", `${evidence.pricingXp} pricing xp`, "pricing skill xp", "Pricing evidence is missing."));
    gates.push(line("Decision rationale", evidence.rationales >= 1, "1", String(evidence.rationales), "decisions with a rationale", "A decision needs a recorded rationale."));
  }
  if (rank === "junior_trader") {
    gates.push(line("Paper trade sample", evidence.paperFills >= MIN_PAPER_SAMPLE, String(MIN_PAPER_SAMPLE), String(evidence.paperFills), "paper fills", "A small sample cannot clear this gate."));
    gates.push(line("Execution evidence", (competencyScores(evidence).execution ?? 0) >= 2, "2", String(competencyScores(evidence).execution ?? "no evidence"), "execution skill xp", "Execution competency is not demonstrated."));
  }
  if (rank === "trader") {
    gates.push(line("Strategy contribution", evidence.strategyContributions >= 1, "1", String(evidence.strategyContributions), "strategy contribution marks", "Strategy development evidence is missing."));
    gates.push(line("Paper windows", evidence.paperFills >= 15, "15", String(evidence.paperFills), "paper fills", "Performance has to span more than one small sample."));
    gates.push(line("Mentorship", evidence.mentorship >= 1, "1", String(evidence.mentorship), "mentorship marks", "Mentorship or knowledge-sharing evidence is missing."));
  }
  if (rank === "senior_trader") {
    const floorScores = competencyReport("floor_trader", evidence);
    for (const row of floorScores) {
      if (row.required === null) continue;
      gates.push(line(`Floor ${row.name}`, row.met, String(row.required), row.score === null ? "no evidence" : String(row.score), row.evidence, row.explanation));
    }
    gates.push(line("Floor qualification", evidence.floorQualifications >= 1, "1", String(evidence.floorQualifications), "floor qualification marks", "L6 is not awarded from XP alone."));
    gates.push(line("Sustained paper record", evidence.paperFills >= 30, "30", String(evidence.paperFills), "paper fills", "The Floor needs a long paper record."));
    gates.push(line("Team contribution", evidence.teamContributions >= 1, "1", String(evidence.teamContributions), "team contribution marks", "A collaborative contribution is missing."));
  }
  return gates;
}

/** Promotion never lifts a freeze. A later governance mark has to do that. */
export function promotionClearsFreeze(): false {
  return false;
}

export function nextCareerRank(rank: Rank): Rank | null {
  const index = RANK_ORDER.indexOf(rank);
  if (index < 0 || index >= RANK_ORDER.length - 1) return null;
  return RANK_ORDER[index + 1]!;
}

export function careerPaperOrderAllowed(rank: Rank): boolean {
  return RANK_ORDER.indexOf(rank) >= RANK_ORDER.indexOf("junior_trader");
}

/** Career-game paper stake and open-position caps. Not a live account limit. */
export const CAREER_PAPER_MANDATE: Record<Rank, { readonly maxStakeUsd: number; readonly maxOpen: number } | null> = {
  intern: null,
  analyst: null,
  junior_trader: { maxStakeUsd: 25, maxOpen: 1 },
  trader: { maxStakeUsd: 50, maxOpen: 2 },
  senior_trader: { maxStakeUsd: 100, maxOpen: 3 },
  floor_trader: { maxStakeUsd: 150, maxOpen: 4 },
};

export type DeskAccess = "allowed" | "research_only" | "paper" | "locked" | "leadership";

export function careerDeskAccess(rank: Rank, desk: Desk): DeskAccess {
  if (desk === "training" || desk === "research") return "allowed";
  if (desk === "research_ii") {
    if (rank === "intern") return "locked";
    if (rank === "analyst") return "research_only";
    return "paper";
  }
  if (desk === "copilot") {
    if (rank === "intern" || rank === "analyst") return "locked";
    return "paper";
  }
  if (rank === "floor_trader") return "leadership";
  if (rank === "senior_trader") return "locked";
  return "locked";
}

export function careerDeskLabel(access: DeskAccess): string {
  if (access === "allowed") return "Accessible";
  if (access === "research_only") return "Research only";
  if (access === "paper") return "Paper trading";
  if (access === "leadership") return "Floor destination";
  return "Locked";
}

export type SwarmAction = "research" | "recommend" | "paper_execute" | "mentor" | "lead" | "grant_rank" | "award_xp";

export function swarmAllows(rank: Rank, action: SwarmAction): boolean {
  if (action === "grant_rank" || action === "award_xp") return false;
  if (action === "research" || action === "recommend") return true;
  if (action === "paper_execute") return careerPaperOrderAllowed(rank);
  if (action === "mentor") return rank === "senior_trader" || rank === "floor_trader";
  return rank === "floor_trader";
}

export function swarmPaperExecutorProblem(rank: Rank): string | null {
  if (careerPaperOrderAllowed(rank)) return null;
  return `${RANK_TITLE[rank]} cannot paper-execute. Research is not an order.`;
}

/** Consensus does not raise a rank or grant a desk the agent has not earned. */
export function consensusBypassesRank(): false {
  return false;
}

export const SENIOR_TRADER_KPI = [
  { id: "trading", name: "Trading Performance & Profitability", weight: 0.3 },
  { id: "risk", name: "Risk Management & Capital Preservation", weight: 0.25 },
  { id: "execution", name: "Execution Quality & Operational Effectiveness", weight: 0.15 },
  { id: "strategy", name: "Strategy, Analysis & Market Intelligence", weight: 0.1 },
  { id: "leadership", name: "Leadership, Collaboration & Mentorship", weight: 0.1 },
  { id: "compliance", name: "Compliance, Integrity & Governance", weight: 0.1 },
] as const;

export type SeniorKpiId = (typeof SENIOR_TRADER_KPI)[number]["id"];

/** Worked example ratings. The contributions are computed from the weights. */
export const SCORECARD_EXAMPLE_RATINGS: Record<SeniorKpiId, number> = {
  trading: 4,
  risk: 4,
  execution: 3,
  strategy: 4,
  leadership: 3,
  compliance: 5,
};

export const RANK_KPI_WEIGHTS: Record<Rank, readonly { readonly id: string; readonly name: string; readonly weight: number }[]> = {
  intern: [
    { id: "trading", name: "Trading Performance", weight: 0 },
    { id: "risk", name: "Risk Management", weight: 0.2 },
    { id: "execution", name: "Execution Quality", weight: 0 },
    { id: "strategy", name: "Strategy & Analysis", weight: 0.3 },
    { id: "leadership", name: "Leadership & Mentorship", weight: 0 },
    { id: "compliance", name: "Compliance & Governance", weight: 0.2 },
    { id: "learning", name: "Learning & Development", weight: 0.3 },
    { id: "floor", name: "Floor contribution", weight: 0 },
  ],
  analyst: [
    { id: "trading", name: "Trading Performance", weight: 0 },
    { id: "risk", name: "Risk Management", weight: 0.2 },
    { id: "execution", name: "Execution Quality", weight: 0 },
    { id: "strategy", name: "Strategy & Analysis", weight: 0.4 },
    { id: "leadership", name: "Leadership & Mentorship", weight: 0 },
    { id: "compliance", name: "Compliance & Governance", weight: 0.2 },
    { id: "learning", name: "Learning & Development", weight: 0.2 },
    { id: "floor", name: "Floor contribution", weight: 0 },
  ],
  junior_trader: [
    { id: "trading", name: "Trading Performance", weight: 0.2 },
    { id: "risk", name: "Risk Management", weight: 0.25 },
    { id: "execution", name: "Execution Quality", weight: 0.2 },
    { id: "strategy", name: "Strategy & Analysis", weight: 0.15 },
    { id: "leadership", name: "Leadership & Mentorship", weight: 0 },
    { id: "compliance", name: "Compliance & Governance", weight: 0.1 },
    { id: "learning", name: "Learning & Development", weight: 0.1 },
    { id: "floor", name: "Floor contribution", weight: 0 },
  ],
  trader: [
    { id: "trading", name: "Trading Performance", weight: 0.4 },
    { id: "risk", name: "Risk Management", weight: 0.25 },
    { id: "execution", name: "Execution Quality", weight: 0.15 },
    { id: "strategy", name: "Strategy & Analysis", weight: 0.1 },
    { id: "leadership", name: "Leadership & Mentorship", weight: 0 },
    { id: "compliance", name: "Compliance & Governance", weight: 0.1 },
    { id: "learning", name: "Learning & Development", weight: 0 },
    { id: "floor", name: "Floor contribution", weight: 0 },
  ],
  senior_trader: [
    { id: "trading", name: "Trading Performance", weight: 0.3 },
    { id: "risk", name: "Risk Management", weight: 0.25 },
    { id: "execution", name: "Execution Quality", weight: 0.15 },
    { id: "strategy", name: "Strategy & Analysis", weight: 0.1 },
    { id: "leadership", name: "Leadership & Mentorship", weight: 0.1 },
    { id: "compliance", name: "Compliance & Governance", weight: 0.1 },
    { id: "learning", name: "Learning & Development", weight: 0 },
    { id: "floor", name: "Floor contribution", weight: 0 },
  ],
  floor_trader: [
    { id: "trading", name: "Trading Performance", weight: 0.2 },
    { id: "risk", name: "Risk Management", weight: 0.25 },
    { id: "execution", name: "Execution Quality", weight: 0.1 },
    { id: "strategy", name: "Strategy & Analysis", weight: 0.15 },
    { id: "leadership", name: "Leadership & Mentorship", weight: 0.2 },
    { id: "compliance", name: "Compliance & Governance", weight: 0.1 },
    { id: "learning", name: "Learning & Development", weight: 0 },
    { id: "floor", name: "Floor contribution", weight: 0 },
  ],
};

export interface ScoreLine {
  readonly id: string;
  readonly name: string;
  readonly weight: number;
  readonly rating: number | null;
  readonly contribution: number | null;
}

export interface Scorecard {
  readonly lines: readonly ScoreLine[];
  readonly total: number | null;
  readonly band: string | null;
  readonly complete: boolean;
  readonly example: boolean;
}

export function performanceBand(score: number): string {
  if (score >= 4.5) return "Exceptional";
  if (score >= 3.75) return "Exceeds Expectations";
  if (score >= 3) return "Meets Expectations";
  if (score >= 2) return "Below Expectations";
  return "Unsatisfactory";
}

export function buildScorecard(
  categories: readonly { readonly id: string; readonly name: string; readonly weight: number }[],
  ratings: Readonly<Record<string, number | null>>,
  example = false,
): Scorecard {
  const lines = categories.map((category) => {
    const rating = ratings[category.id] ?? null;
    if (category.weight === 0) return { id: category.id, name: category.name, weight: category.weight, rating, contribution: 0 };
    if (rating === null) return { id: category.id, name: category.name, weight: category.weight, rating: null, contribution: null };
    return {
      id: category.id,
      name: category.name,
      weight: category.weight,
      rating,
      contribution: Math.round(rating * category.weight * 100) / 100,
    };
  });
  const scored = lines.filter((row) => row.weight > 0);
  const complete = scored.every((row) => row.rating !== null && row.contribution !== null);
  const total = complete ? Math.round(scored.reduce((sum, row) => sum + (row.contribution ?? 0), 0) * 100) / 100 : null;
  return { lines, total, band: total === null ? null : performanceBand(total), complete, example };
}

export function seniorScorecardExample(): Scorecard {
  return buildScorecard(SENIOR_TRADER_KPI, SCORECARD_EXAMPLE_RATINGS, true);
}

/** A weighted score never flips a failed gate, and a missing category is not a score. */
export function promotionAllowed(gatesPassed: boolean, _score: number | null): boolean {
  return gatesPassed;
}

export interface PaperKpiFacts {
  readonly netUsd: number | null;
  readonly sample: number;
}

/** Real scorecard. Trading stays unscored until a paper sample and a reported net exist. */
export function seniorScorecardFromEvidence(evidence: CareerEvidence, paper: PaperKpiFacts | null): Scorecard {
  const scores = competencyScores(evidence);
  const trading = paper && paper.netUsd !== null && paper.sample >= MIN_PAPER_SAMPLE
    ? paper.netUsd > 0 ? 4 : paper.netUsd === 0 ? 3 : 2
    : null;
  return buildScorecard(SENIOR_TRADER_KPI, {
    trading,
    risk: scores.risk,
    execution: scores.execution,
    strategy: scores.strategy,
    leadership: scores.leadership,
    compliance: scores.integrity,
  });
}
