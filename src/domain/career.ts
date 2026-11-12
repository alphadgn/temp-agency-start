import { RANK_ORDER, type Desk, type EmploymentEvent, type Rank, type Skill } from "./events";

/**
 * Career state. Folded from the event array on every read; never stored.
 * There is no financial field here and none may be added.
 */
export interface CareerRecord {
  readonly tempId: number;
  readonly rank: Rank;
  readonly xp: number;
  readonly xpBySkill: Record<Skill, number>;
  readonly unitsOfWork: number;
  readonly shiftsWorked: number;
  readonly onShift: boolean;
  readonly currentDesk: Desk | null;
  readonly currentShiftStartedAt: number | null;
  readonly lastEventAt: number | null;
  readonly decisionsRecorded: number;
  readonly standAsides: number;
  /** Decisions recorded / decisions required across sealed assignments, 0-1. */
  readonly decisionCoverage: number | null;
  /** Worst peak drawdown as a fraction of the mandate ceiling. */
  readonly drawdownVsMandate: number | null;
  /** Turnover used as a fraction of the mandate ceiling. */
  readonly turnoverVsMandate: number | null;
  readonly sealedAssignments: readonly string[];
  /** Assignments given and not yet sealed. Folded, never stored. */
  readonly openAssignments: readonly OpenAssignment[];
  readonly xpAwards: readonly { at: number; amount: number; reason: string }[];
}

export interface OpenAssignment {
  readonly assignmentId: string;
  readonly jobId: string;
  readonly title: string;
  readonly desk: Desk;
  readonly at: number;
  readonly decisionsRequired: number;
  readonly mandateDrawdownBps: number;
  readonly mandateTurnoverTurns: number;
}

const ZERO_SKILLS: Record<Skill, number> = {
  pricing: 0,
  risk: 0,
  execution: 0,
  research: 0,
};

/**
 * Fold career state from the record. Work quality only.
 * `financial_result` is deliberately not matched.
 */
export function foldCareer(tempId: number, events: readonly EmploymentEvent[]): CareerRecord {
  events = currentCareerEvents(tempId, events);
  let rank: Rank = "intern";
  let xp = 0;
  const xpBySkill: Record<Skill, number> = { ...ZERO_SKILLS };
  let unitsOfWork = 0;
  let shiftsWorked = 0;
  let onShift = false;
  let currentDesk: Desk | null = null;
  let currentShiftStartedAt: number | null = null;
  let lastEventAt: number | null = null;
  let decisionsRecorded = 0;
  let standAsides = 0;
  let requiredTotal = 0;
  let recordedTotal = 0;
  let drawdownVsMandate: number | null = null;
  let turnoverVsMandate: number | null = null;
  const sealedAssignments: string[] = [];
  const openAssignments = new Map<string, OpenAssignment>();
  const xpAwards: { at: number; amount: number; reason: string }[] = [];

  const ordered = [...events].sort((a, b) => a.at - b.at);

  for (const event of ordered) {
    if (event.tempId !== tempId) continue;
    if (event.type !== "financial_result") {
      lastEventAt = event.at;
    }

    switch (event.type) {
      case "clock_in":
        onShift = true;
        currentDesk = event.desk;
        currentShiftStartedAt = event.at;
        break;
      case "clock_out":
        onShift = false;
        currentDesk = null;
        currentShiftStartedAt = null;
        shiftsWorked += 1;
        break;
      case "work_unit":
        unitsOfWork += 1;
        xp += event.xp.amount;
        xpBySkill[event.xp.skill] += event.xp.amount;
        xpAwards.push({ at: event.at, amount: event.xp.amount, reason: event.xp.reason });
        break;
      case "decision":
        decisionsRecorded += 1;
        if (event.stance === "stand_aside") standAsides += 1;
        xp += event.xp.amount;
        xpBySkill[event.xp.skill] += event.xp.amount;
        xpAwards.push({ at: event.at, amount: event.xp.amount, reason: event.xp.reason });
        break;
      // Filing a note is not the achievement, so `intel_published` pays
      // nothing. Being useful to a trader is, so `intel_cited` pays its author.
      case "intel_cited":
        xp += event.xp.amount;
        xpBySkill[event.xp.skill] += event.xp.amount;
        xpAwards.push({ at: event.at, amount: event.xp.amount, reason: event.xp.reason });
        break;

      case "assignment_given":
        openAssignments.set(event.assignmentId, {
          assignmentId: event.assignmentId,
          jobId: event.jobId,
          title: event.title,
          desk: event.desk,
          at: event.at,
          decisionsRequired: event.decisionsRequired,
          mandateDrawdownBps: event.mandateDrawdownBps,
          mandateTurnoverTurns: event.mandateTurnoverTurns,
        });
        break;
      case "assignment_sealed": {
        sealedAssignments.push(event.assignmentId);
        openAssignments.delete(event.assignmentId);
        requiredTotal += event.decisionsRequired;
        recordedTotal += event.decisionsRecorded;
        const dd =
          event.mandateDrawdownBps > 0 ? event.peakDrawdownBps / event.mandateDrawdownBps : null;
        if (dd !== null) drawdownVsMandate = Math.max(drawdownVsMandate ?? 0, dd);
        const to =
          event.mandateTurnoverTurns > 0 ? event.turnoverTurns / event.mandateTurnoverTurns : null;
        if (to !== null) turnoverVsMandate = Math.max(turnoverVsMandate ?? 0, to);
        xp += event.xp.amount;
        xpBySkill[event.xp.skill] += event.xp.amount;
        xpAwards.push({ at: event.at, amount: event.xp.amount, reason: event.xp.reason });
        break;
      }
      case "promotion_granted":
        rank = event.to;
        break;
      default:
        // financial_result and anything else: not career state.
        break;
    }
  }

  return {
    tempId,
    rank,
    xp,
    xpBySkill,
    unitsOfWork,
    shiftsWorked,
    onShift,
    currentDesk,
    currentShiftStartedAt,
    lastEventAt,
    decisionsRecorded,
    standAsides,
    decisionCoverage: requiredTotal > 0 ? recordedTotal / requiredTotal : null,
    drawdownVsMandate,
    turnoverVsMandate,
    sealedAssignments,
    openAssignments: [...openAssignments.values()],
    xpAwards,
  };
}

/** A rehire after an observed transfer starts fresh; older history is retained. */
export function currentCareerEvents(tempId: number, events: readonly EmploymentEvent[]) {
  const resetAt = events.filter((e) => e.tempId === tempId && e.type === "hired").reduce((at, e) => Math.max(at, e.at), -Infinity);
  return events.filter((e) => e.tempId !== tempId || e.at >= resetAt);
}

export interface PromotionRequirement {
  readonly label: string;
  readonly met: boolean;
  readonly detail: string;
}

export interface PromotionVerdict {
  readonly currentRank: Rank;
  readonly nextRank: Rank | null;
  readonly promotable: boolean;
  readonly requirements: readonly PromotionRequirement[];
}

interface RankGate {
  readonly xp: number;
  readonly unitsOfWork: number;
  readonly sealedAssignments: number;
  readonly minCoverage: number;
}

const GATES: Record<Rank, RankGate> = {
  intern: { xp: 120, unitsOfWork: 12, sealedAssignments: 1, minCoverage: 0.8 },
  analyst: { xp: 420, unitsOfWork: 40, sealedAssignments: 2, minCoverage: 0.85 },
  junior_trader: { xp: 900, unitsOfWork: 70, sealedAssignments: 3, minCoverage: 0.9 },
  trader: { xp: 1600, unitsOfWork: 110, sealedAssignments: 4, minCoverage: 0.9 },
  senior_trader: { xp: 2600, unitsOfWork: 160, sealedAssignments: 5, minCoverage: 0.95 },
  floor_trader: {
    xp: Infinity,
    unitsOfWork: Infinity,
    sealedAssignments: Infinity,
    minCoverage: 1,
  },
};

/**
 * Promotion takes a CareerRecord and nothing else. A profit-based rule is
 * unwritable here: there is no money in the argument type.
 */
export function evaluatePromotion(record: CareerRecord): PromotionVerdict {
  const index = RANK_ORDER.indexOf(record.rank);
  const nextRank = index >= 0 && index < RANK_ORDER.length - 1 ? RANK_ORDER[index + 1]! : null;
  if (!nextRank) {
    return {
      currentRank: record.rank,
      nextRank: null,
      promotable: false,
      requirements: [
        { label: "Top of ladder", met: true, detail: "Floor Trader is the last rung." },
      ],
    };
  }

  const gate = GATES[record.rank];
  const coverage = record.decisionCoverage;
  const drawdown = record.drawdownVsMandate;
  const turnover = record.turnoverVsMandate;

  const requirements: PromotionRequirement[] = [
    {
      label: "XP",
      met: record.xp >= gate.xp,
      detail: `${record.xp} of ${gate.xp} from logged work`,
    },
    {
      label: "Units of work",
      met: record.unitsOfWork >= gate.unitsOfWork,
      detail: `${record.unitsOfWork} of ${gate.unitsOfWork}`,
    },
    {
      label: "Sealed assignments",
      met: record.sealedAssignments.length >= gate.sealedAssignments,
      detail: `${record.sealedAssignments.length} of ${gate.sealedAssignments}`,
    },
    {
      label: "Decision coverage",
      met: coverage !== null && coverage >= gate.minCoverage,
      detail:
        coverage === null
          ? "no sealed assignment yet"
          : `${(coverage * 100).toFixed(0)}% of required decisions recorded`,
    },
    {
      label: "Drawdown vs mandate",
      met: drawdown !== null && drawdown <= 1,
      detail:
        drawdown === null
          ? "no mandate exercised yet"
          : `${(drawdown * 100).toFixed(0)}% of ceiling used`,
    },
    {
      label: "Turnover vs mandate",
      met: turnover !== null && turnover <= 1,
      detail:
        turnover === null
          ? "no mandate exercised yet"
          : `${(turnover * 100).toFixed(0)}% of ceiling used`,
    },
  ];

  return {
    currentRank: record.rank,
    nextRank,
    promotable: requirements.every((r) => r.met),
    requirements,
  };
}

/** Progress toward The Floor as a count of rungs cleared, out of 7 cells. */
export function floorProgressCells(record: CareerRecord): number {
  const index = RANK_ORDER.indexOf(record.rank);
  const base = index + 1;
  const verdict = evaluatePromotion(record);
  return Math.min(7, verdict.promotable ? base + 1 : base);
}
