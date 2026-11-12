import { evaluatePromotion, foldCareer, currentCareerEvents } from "./career";
import type {
  AssignmentGivenEvent,
  AssignmentSealedEvent,
  DecisionEvent,
  EmploymentEvent,
  PromotionGrantedEvent,
  Rank,
  WorkUnitEvent,
} from "./events";
import { TRAINING_MODULES, type Job } from "./jobs";

/**
 * Automatic training. A TEMP is hired as an Intern, and an Intern's desk
 * places nothing. From the moment it is hired it trains itself:
 *
 *  1. It takes the training modules, each one in the time the module states.
 *  2. It works a paper desk: it prices live markets and records a decision on
 *     each (a take or a stand-aside) without placing anything.
 *  3. When every module is done and the paper decisions are in, the probation
 *     is sealed with its paper drawdown and turnover against the mandate.
 *  4. The same `evaluatePromotion` every promotion goes through is asked. If it
 *     passes, the TEMP is promoted to Analyst, the first rank that may trade.
 *     If it does not, a fresh probation starts and it keeps training.
 *
 * Pure: the caller supplies the clock, the record and the priced markets.
 */

export const PROBATION: Job = {
  jobId: "J-TRN-02",
  title: "Probation: paper desk",
  desk: "training",
  rankFloor: "intern",
  decisionsRequired: 12,
  // Wide enough for honest paper noise; a breach still fails the gate.
  mandateDrawdownBps: 1500,
  mandateTurnoverTurns: 2,
  xpOnSeal: 120,
  xpSkill: "risk",
  brief:
    "Price live markets and record a decision on each, takes and stand-asides, on paper. Nothing is placed. Sealed once every module is done and the decisions are in.",
};

/** The rank automatic training stops at: the first one whose desk may trade. */
export const TRAINED_RANK: Rank = "analyst";

/** Paper decisions recorded per tick, so practice spreads across live reads. */
export const PRACTICE_PER_TICK = 4;
/** The paper book every probation is measured against. */
export const PAPER_BOOK_USD = 100;
export const PAPER_STAKE_USD = 5;

const PRACTICE_UNIT_XP = 5;
const PRACTICE_DECISION_XP = 5;

/** One live market, priced, as the paper desk sees it. */
export interface PaperMarket {
  readonly question: string;
  /** Venue midpoint for YES, cents. */
  readonly venueYesCents: number;
  readonly modelYesCents: number;
  readonly outcome: "yes" | "no";
  /** Edge after crossing the spread, points. */
  readonly edgePoints: number;
  readonly edgeFloorPoints: number;
  readonly actionable: boolean;
}

export interface TrainingStep {
  readonly events: readonly EmploymentEvent[];
  /** Set when this step promoted the TEMP. */
  readonly promotedTo: Rank | null;
  /** True when the TEMP needs live markets to keep practising. */
  readonly wantsMarkets: boolean;
}

export interface TrainingProgress {
  readonly training: boolean;
  readonly rank: Rank;
  readonly modulesDone: number;
  readonly modulesTotal: number;
  /** When the next module completes, epoch ms; null when none is left. */
  readonly nextModuleAt: number | null;
  readonly decisionsRecorded: number;
  readonly decisionsRequired: number;
  readonly startedAt: number | null;
  /** Earliest the probation can seal, from module timing alone. */
  readonly readyNoEarlierThan: number | null;
}

const moduleReason = (moduleId: string) => `training module ${moduleId} completed`;

function modulesCompleted(tempId: number, events: readonly EmploymentEvent[]): Set<string> {
  const done = new Set<string>();
  for (const e of events) {
    if (e.tempId !== tempId || e.type !== "work_unit" || e.desk !== "training") continue;
    const m = TRAINING_MODULES.find((t) => e.xp.reason === moduleReason(t.moduleId));
    if (m) done.add(m.moduleId);
  }
  return done;
}

function openProbation(tempId: number, events: readonly EmploymentEvent[]) {
  return (
    foldCareer(tempId, events).openAssignments.find((a) => a.jobId === PROBATION.jobId) ?? null
  );
}

function paperDecisions(
  tempId: number,
  since: number,
  events: readonly EmploymentEvent[],
): DecisionEvent[] {
  return events.filter(
    (e): e is DecisionEvent =>
      e.tempId === tempId && e.type === "decision" && e.desk === "training" && e.at >= since,
  );
}

/** Module i completes this long after the probation starts: modules run back to back. */
function moduleDueAt(start: number, index: number): number {
  let minutes = 0;
  for (let i = 0; i <= index; i++) minutes += TRAINING_MODULES[i]!.minutes;
  return start + minutes * 60_000;
}

function paperEntryCents(d: DecisionEvent): number {
  return d.stance === "buy_yes" ? d.venueCents : 100 - d.venueCents;
}

/**
 * Paper drawdown and turnover for a probation: every take re-marked at the
 * current venue midpoint. A take whose market is no longer on the board is not
 * re-marked and is counted at cost.
 */
export function paperBook(
  decisions: readonly DecisionEvent[],
  markets: readonly PaperMarket[],
): { peakDrawdownBps: number; turnoverTurns: number } {
  const takes = decisions.filter((d) => d.stance !== "stand_aside");
  let lossUsd = 0;
  for (const d of takes) {
    const now = markets.find((m) => m.question === d.market);
    if (!now) continue;
    const entry = paperEntryCents(d);
    const mark = d.stance === "buy_yes" ? now.venueYesCents : 100 - now.venueYesCents;
    if (entry > 0 && mark < entry) lossUsd += PAPER_STAKE_USD * ((entry - mark) / entry);
  }
  return {
    peakDrawdownBps: Math.round((lossUsd / PAPER_BOOK_USD) * 10_000),
    turnoverTurns: (takes.length * PAPER_STAKE_USD) / PAPER_BOOK_USD,
  };
}

/**
 * One training step for one TEMP. Returns the events to append; an empty list
 * means there is nothing to do yet (a module is still running, or the TEMP is
 * already trained).
 */
export function trainingStep(
  tempId: number,
  events: readonly EmploymentEvent[],
  now: number,
  markets: readonly PaperMarket[] | null,
  makeId: () => string,
): TrainingStep {
  events = currentCareerEvents(tempId, events);
  const out: EmploymentEvent[] = [];
  const all = () => [...events, ...out];
  const hired = events.some((e) => e.tempId === tempId && e.type === "hired");
  if (!hired || foldCareer(tempId, events).rank !== "intern") {
    return { events: [], promotedTo: null, wantsMarkets: false };
  }

  // 1. Enrol: a probation is always open while the TEMP is an Intern.
  let probation = openProbation(tempId, events);
  if (!probation) {
    const given: AssignmentGivenEvent = {
      id: makeId(),
      at: now,
      tempId,
      type: "assignment_given",
      assignmentId: `PROB-${tempId}-${now}`,
      jobId: PROBATION.jobId,
      desk: PROBATION.desk,
      title: PROBATION.title,
      decisionsRequired: PROBATION.decisionsRequired,
      mandateDrawdownBps: PROBATION.mandateDrawdownBps,
      mandateTurnoverTurns: PROBATION.mandateTurnoverTurns,
      xpOnSeal: PROBATION.xpOnSeal,
      xpSkill: PROBATION.xpSkill,
    };
    out.push(given);
    probation = openProbation(tempId, all())!;
  }

  // 2. Modules, back to back, each finishing when its stated time has run.
  const done = modulesCompleted(tempId, all());
  TRAINING_MODULES.forEach((m, i) => {
    if (done.has(m.moduleId)) return;
    const due = moduleDueAt(probation!.at, i);
    if (due > now) return;
    const unit: WorkUnitEvent = {
      id: makeId(),
      at: due,
      tempId,
      type: "work_unit",
      desk: "training",
      summary: `${m.title}: training module ${m.moduleId} completed`,
      xp: { amount: m.xp, reason: moduleReason(m.moduleId), skill: m.skill },
    };
    out.push(unit);
    done.add(m.moduleId);
  });

  // 3. Paper desk: price live markets and record a decision on each.
  const recorded = paperDecisions(tempId, probation.at, all());
  const remaining = probation.decisionsRequired - recorded.length;
  if (remaining > 0 && markets) {
    const seen = new Set(recorded.map((d) => d.market));
    const fresh = markets.filter((m) => !seen.has(m.question));
    for (const m of fresh.slice(0, Math.min(remaining, PRACTICE_PER_TICK))) {
      const stance = m.actionable ? (m.outcome === "yes" ? "buy_yes" : "buy_no") : "stand_aside";
      out.push({
        id: makeId(),
        at: now,
        tempId,
        type: "work_unit",
        desk: "training",
        summary: `priced on paper: ${m.question}`,
        xp: { amount: PRACTICE_UNIT_XP, reason: "paper desk: market priced", skill: "pricing" },
      });
      out.push({
        id: makeId(),
        at: now,
        tempId,
        type: "decision",
        desk: "training",
        market: m.question,
        stance,
        venueCents: m.venueYesCents,
        modelCents: m.modelYesCents,
        edgePoints: m.edgePoints,
        edgeFloorPoints: m.edgeFloorPoints,
        rationale:
          stance === "stand_aside"
            ? `paper: stood aside, ${m.edgePoints.toFixed(1)}pt against a ${m.edgeFloorPoints.toFixed(1)}pt floor`
            : `paper: took ${m.outcome.toUpperCase()}, ${m.edgePoints.toFixed(1)}pt clears the ${m.edgeFloorPoints.toFixed(1)}pt floor`,
        xp: {
          amount: PRACTICE_DECISION_XP,
          reason: "paper desk: decision recorded",
          skill: stance === "stand_aside" ? "risk" : "research",
        },
      } satisfies DecisionEvent);
    }
  }

  // 4. Seal once every module is done and the decisions are in.
  const decisions = paperDecisions(tempId, probation.at, all());
  const allModules = done.size === TRAINING_MODULES.length;
  let promotedTo: Rank | null = null;
  if (allModules && decisions.length >= probation.decisionsRequired && markets) {
    const book = paperBook(decisions, markets);
    const sealed: AssignmentSealedEvent = {
      id: makeId(),
      at: now,
      tempId,
      type: "assignment_sealed",
      assignmentId: probation.assignmentId,
      desk: "training",
      title: probation.title,
      decisionsRequired: probation.decisionsRequired,
      decisionsRecorded: decisions.length,
      peakDrawdownBps: book.peakDrawdownBps,
      mandateDrawdownBps: probation.mandateDrawdownBps,
      turnoverTurns: book.turnoverTurns,
      mandateTurnoverTurns: probation.mandateTurnoverTurns,
      xp: {
        amount: PROBATION.xpOnSeal,
        reason: `probation ${probation.assignmentId} sealed`,
        skill: PROBATION.xpSkill,
      },
    };
    out.push(sealed);

    // 5. The ordinary promotion gate, unchanged. Failing it means another probation.
    const career = foldCareer(tempId, all());
    const verdict = evaluatePromotion(career);
    if (verdict.promotable && verdict.nextRank) {
      const promotion: PromotionGrantedEvent = {
        id: makeId(),
        at: now,
        tempId,
        type: "promotion_granted",
        from: career.rank,
        to: verdict.nextRank,
        evidence: career.sealedAssignments,
      };
      out.push(promotion);
      promotedTo = verdict.nextRank;
    }
  }

  const stillPractising =
    promotedTo === null &&
    paperDecisions(tempId, probation.at, all()).length < probation.decisionsRequired;
  const readyToSeal = promotedTo === null && allModules && !stillPractising;
  return { events: out, promotedTo, wantsMarkets: stillPractising || readyToSeal };
}

/** Where a TEMP is in its training, for the screens. */
export function trainingProgress(
  tempId: number,
  events: readonly EmploymentEvent[],
): TrainingProgress {
  events = currentCareerEvents(tempId, events);
  const career = foldCareer(tempId, events);
  const done = modulesCompleted(tempId, events);
  const probation = openProbation(tempId, events);
  const start = probation?.at ?? null;
  let nextModuleAt: number | null = null;
  if (start !== null) {
    const i = TRAINING_MODULES.findIndex((m) => !done.has(m.moduleId));
    if (i >= 0) nextModuleAt = moduleDueAt(start, i);
  }
  return {
    training: career.rank === "intern",
    rank: career.rank,
    modulesDone: done.size,
    modulesTotal: TRAINING_MODULES.length,
    nextModuleAt,
    decisionsRecorded: start === null ? 0 : paperDecisions(tempId, start, events).length,
    decisionsRequired: probation?.decisionsRequired ?? PROBATION.decisionsRequired,
    startedAt: start,
    readyNoEarlierThan: start === null ? null : moduleDueAt(start, TRAINING_MODULES.length - 1),
  };
}
