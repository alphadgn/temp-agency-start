import { foldCareer, currentCareerEvents } from "./career";
import { trainingProgress, PROBATION } from "./auto-training";
import { pendingPromotion } from "./promotion-sign";
import { foldRoster } from "./roster";
import type { Desk, EmploymentEvent, Rank } from "./events";

/**
 * Pure progress & stall diagnostics for the Hires dashboard.
 * Categorises every hired TEMP without mutating state or fabricating status.
 */

export type HireStage = "posted" | "training" | "awaiting_countersign" | "stalled";

export type StallReason =
  | "unverified_wallet"
  | "awaiting_enrolment"
  | "module_overdue"
  | "awaiting_markets"
  | "probation_breached"
  | "standing_down"
  | null;

export interface HiredTempStatus {
  readonly tempId: number;
  readonly name: string;
  readonly rank: Rank;
  readonly xp: number;
  readonly desk: Desk | null;
  readonly venue: string | null;
  readonly active: boolean;
  readonly stage: HireStage;
  readonly stageLabel: string;
  readonly stallReason: StallReason;
  readonly diagnostic: string;
  /** 0 to 4 completed milestones: Hired, Enrolled, Modules, Paper Desk / Posted. */
  readonly segmentsCompleted: number;
  readonly progressPct: number;
  readonly modulesDone: number;
  readonly modulesTotal: number;
  readonly decisionsRecorded: number;
  readonly decisionsRequired: number;
  readonly pendingPromotionTo: Rank | null;
  readonly canRerunTraining: boolean;
}

export interface HiresSummary {
  readonly hired: number;
  readonly posted: number;
  readonly training: number;
  readonly stalled: number;
}

export interface ActiveAssignmentInfo {
  readonly tempId: number;
  readonly desk: Desk;
  readonly venue: string;
  readonly active: boolean;
  readonly createdAt: string;
}

/** Grace period before an unenrolled or overdue intern is flagged as stalled (15 minutes). */
export const STALL_GRACE_MS = 15 * 60_000;

export function buildHireProgress(input: {
  readonly events: readonly EmploymentEvent[];
  readonly assignments: readonly ActiveAssignmentInfo[];
  readonly heldTokenIds: readonly number[] | null;
  readonly now: number;
}): { readonly items: readonly HiredTempStatus[]; readonly summary: HiresSummary } {
  const roster = foldRoster(input.events);
  const activeMap = new Map<number, ActiveAssignmentInfo>();
  for (const a of input.assignments) {
    if (a.active) activeMap.set(a.tempId, a);
  }
  const heldSet = input.heldTokenIds !== null ? new Set(input.heldTokenIds) : null;

  const items: HiredTempStatus[] = roster.map((entry) => {
    const tempId = entry.tempId;
    const careerEvents = currentCareerEvents(tempId, input.events);
    const career = foldCareer(tempId, careerEvents);
    const progress = trainingProgress(tempId, careerEvents);
    const waiting = pendingPromotion(tempId, careerEvents);
    const assignment = activeMap.get(tempId) ?? null;
    const hiredEvent = careerEvents.find((e) => e.tempId === tempId && e.type === "hired");
    const hiredAt = hiredEvent?.at ?? entry.hiredAt;
    const isHeld = heldSet === null ? true : heldSet.has(tempId);

    const breachedProbations = careerEvents.filter(
      (e) =>
        e.tempId === tempId &&
        e.type === "assignment_sealed" &&
        e.desk === "training" &&
        (e.peakDrawdownBps > e.mandateDrawdownBps || e.turnoverTurns > e.mandateTurnoverTurns),
    );

    // Unverified ownership takes top priority.
    if (!isHeld) {
      return {
        tempId,
        name: entry.name,
        rank: career.rank,
        xp: career.xp,
        desk: assignment?.desk ?? null,
        venue: assignment?.venue ?? null,
        active: assignment !== null,
        stage: "stalled",
        stageLabel: "UNVERIFIED",
        stallReason: "unverified_wallet",
        diagnostic: "Not held by your linked wallets on-chain. Re-verify ownership or transfer back to resume.",
        segmentsCompleted: 1,
        progressPct: 25,
        modulesDone: progress.modulesDone,
        modulesTotal: progress.modulesTotal,
        decisionsRecorded: progress.decisionsRecorded,
        decisionsRequired: progress.decisionsRequired,
        pendingPromotionTo: waiting?.to ?? null,
        canRerunTraining: false,
      };
    }

    // Already promoted beyond Intern.
    if (!progress.training) {
      if (!assignment) {
        return {
          tempId,
          name: entry.name,
          rank: career.rank,
          xp: career.xp,
          desk: null,
          venue: null,
          active: false,
          stage: "stalled",
          stageLabel: "STANDING DOWN",
          stallReason: "standing_down",
          diagnostic: "Trained but not currently posted to a desk. Re-post from Your TEMPs to resume shifts.",
          segmentsCompleted: 3,
          progressPct: 75,
          modulesDone: progress.modulesDone,
          modulesTotal: progress.modulesTotal,
          decisionsRecorded: progress.decisionsRecorded,
          decisionsRequired: progress.decisionsRequired,
          pendingPromotionTo: null,
          canRerunTraining: false,
        };
      }
      return {
        tempId,
        name: entry.name,
        rank: career.rank,
        xp: career.xp,
        desk: assignment.desk,
        venue: assignment.venue,
        active: true,
        stage: "posted",
        stageLabel: "POSTED",
        stallReason: null,
        diagnostic: "Trained and active on desk. Eligible to trade under account strategy and safety gates.",
        segmentsCompleted: 4,
        progressPct: 100,
        modulesDone: progress.modulesTotal,
        modulesTotal: progress.modulesTotal,
        decisionsRecorded: progress.decisionsRequired,
        decisionsRequired: progress.decisionsRequired,
        pendingPromotionTo: null,
        canRerunTraining: false,
      };
    }

    // Earned promotion waiting for holder countersign.
    if (waiting) {
      return {
        tempId,
        name: entry.name,
        rank: career.rank,
        xp: career.xp,
        desk: assignment?.desk ?? "training",
        venue: assignment?.venue ?? null,
        active: assignment !== null,
        stage: "awaiting_countersign",
        stageLabel: "NEEDS COUNTERSIGN",
        stallReason: null,
        diagnostic: `Promotion to ${waiting.to} earned. Countersign to move onto Research Desk II.`,
        segmentsCompleted: 3,
        progressPct: 90,
        modulesDone: progress.modulesDone,
        modulesTotal: progress.modulesTotal,
        decisionsRecorded: progress.decisionsRecorded,
        decisionsRequired: progress.decisionsRequired,
        pendingPromotionTo: waiting.to,
        canRerunTraining: false,
      };
    }

    // Intern training diagnostics.
    const enrolled = progress.startedAt !== null;
    const allModulesDone = progress.modulesDone >= progress.modulesTotal;
    const decisionsDone = progress.decisionsRecorded >= progress.decisionsRequired;

    let segments = 1; // Hired
    if (enrolled) segments = 2;
    if (allModulesDone || progress.modulesDone >= Math.ceil(progress.modulesTotal / 2)) segments = 3;

    const moduleRatio = progress.modulesTotal > 0 ? progress.modulesDone / progress.modulesTotal : 0;
    const decisionRatio = progress.decisionsRequired > 0 ? progress.decisionsRecorded / progress.decisionsRequired : 0;
    const progressPct = Math.min(95, Math.max(15, Math.round(15 + moduleRatio * 40 + decisionRatio * 40)));

    // Check stall conditions.
    if (!enrolled && input.now - hiredAt > STALL_GRACE_MS) {
      return {
        tempId,
        name: entry.name,
        rank: career.rank,
        xp: career.xp,
        desk: assignment?.desk ?? "training",
        venue: assignment?.venue ?? null,
        active: assignment !== null,
        stage: "stalled",
        stageLabel: "STALLED",
        stallReason: "awaiting_enrolment",
        diagnostic: "Stuck at Step 1: Probation enrolment has not started yet. Run a training step now.",
        segmentsCompleted: 1,
        progressPct: 20,
        modulesDone: progress.modulesDone,
        modulesTotal: progress.modulesTotal,
        decisionsRecorded: progress.decisionsRecorded,
        decisionsRequired: progress.decisionsRequired,
        pendingPromotionTo: null,
        canRerunTraining: true,
      };
    }

    if (progress.nextModuleAt !== null && input.now - progress.nextModuleAt > STALL_GRACE_MS) {
      return {
        tempId,
        name: entry.name,
        rank: career.rank,
        xp: career.xp,
        desk: assignment?.desk ?? "training",
        venue: assignment?.venue ?? null,
        active: assignment !== null,
        stage: "stalled",
        stageLabel: "STALLED",
        stallReason: "module_overdue",
        diagnostic: `Stuck at Step 2: Training module tick overdue (${progress.modulesDone}/${progress.modulesTotal} done). Re-run training step.`,
        segmentsCompleted: segments,
        progressPct,
        modulesDone: progress.modulesDone,
        modulesTotal: progress.modulesTotal,
        decisionsRecorded: progress.decisionsRecorded,
        decisionsRequired: progress.decisionsRequired,
        pendingPromotionTo: null,
        canRerunTraining: true,
      };
    }

    if (allModulesDone && !decisionsDone && progress.startedAt !== null && input.now - progress.startedAt > STALL_GRACE_MS) {
      return {
        tempId,
        name: entry.name,
        rank: career.rank,
        xp: career.xp,
        desk: assignment?.desk ?? "training",
        venue: assignment?.venue ?? null,
        active: assignment !== null,
        stage: "stalled",
        stageLabel: "STALLED",
        stallReason: "awaiting_markets",
        diagnostic: `Stuck at Step 3: Paper desk waiting on live market reads (${progress.decisionsRecorded}/${progress.decisionsRequired} decisions).`,
        segmentsCompleted: 3,
        progressPct,
        modulesDone: progress.modulesDone,
        modulesTotal: progress.modulesTotal,
        decisionsRecorded: progress.decisionsRecorded,
        decisionsRequired: progress.decisionsRequired,
        pendingPromotionTo: null,
        canRerunTraining: true,
      };
    }

    if (breachedProbations.length > 0 && progress.decisionsRecorded === 0) {
      return {
        tempId,
        name: entry.name,
        rank: career.rank,
        xp: career.xp,
        desk: assignment?.desk ?? "training",
        venue: assignment?.venue ?? null,
        active: assignment !== null,
        stage: "stalled",
        stageLabel: "PROBATION RETRY",
        stallReason: "probation_breached",
        diagnostic: `Previous probation (${PROBATION.title}) breached mandate limits. Restarted training probation.`,
        segmentsCompleted: 2,
        progressPct: Math.min(progressPct, 40),
        modulesDone: progress.modulesDone,
        modulesTotal: progress.modulesTotal,
        decisionsRecorded: progress.decisionsRecorded,
        decisionsRequired: progress.decisionsRequired,
        pendingPromotionTo: null,
        canRerunTraining: true,
      };
    }

    return {
      tempId,
      name: entry.name,
      rank: career.rank,
      xp: career.xp,
      desk: assignment?.desk ?? "training",
      venue: assignment?.venue ?? null,
      active: assignment !== null,
      stage: "training",
      stageLabel: "IN TRAINING",
      stallReason: null,
      diagnostic: enrolled
        ? `Modules ${progress.modulesDone}/${progress.modulesTotal} · Paper desk ${progress.decisionsRecorded}/${progress.decisionsRequired} decisions.`
        : "Enrolling in probation on the next tick.",
      segmentsCompleted: segments,
      progressPct,
      modulesDone: progress.modulesDone,
      modulesTotal: progress.modulesTotal,
      decisionsRecorded: progress.decisionsRecorded,
      decisionsRequired: progress.decisionsRequired,
      pendingPromotionTo: null,
      canRerunTraining: true,
    };
  });

  const summary: HiresSummary = {
    hired: items.length,
    posted: items.filter((i) => i.stage === "posted").length,
    training: items.filter((i) => i.stage === "training" || i.stage === "awaiting_countersign").length,
    stalled: items.filter((i) => i.stage === "stalled").length,
  };

  return { items, summary };
}