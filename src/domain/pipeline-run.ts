/**
 * In-app Think Tank stages. Gates are this code. A stage ends on a verdict.
 * Senior Technical Analyst 1 routes improvements to the Senior Technical
 * Advisor only. The Advisor routes improvements back to the Chief of Staff
 * only. Nothing here places an order.
 */
import type { StageMap, StageRecord, ThinkTankStageId } from "@/domain/muse-qc";

export const IN_APP_STAGES = [
  "research",
  "fact_check",
  "qc",
  "chief_of_staff",
  "senior_technical_analyst_1",
] as const;

export type InAppStageId = (typeof IN_APP_STAGES)[number];

export type PipelineStageStatus =
  | "pending"
  | "running"
  | "completed"
  | "returned_for_revision"
  | "blocked"
  | "failed"
  | "not_applicable";

export interface FactCorrection {
  readonly field: string;
  readonly correctedValue: string;
  readonly source: string;
}

export interface FactCheckOutcome {
  readonly status: "completed" | "blocked";
  readonly verdict: "pass" | "fail";
  readonly correction: FactCorrection | null;
  readonly summary: string;
}

/**
 * The Fact Checker compares the claimed number with an independent reading.
 * Re-reading the Researcher's own text is not an independent source.
 * A present wrong value is corrected here. There is no send-back verdict.
 * A missing packet is the only drop.
 */
export function factCheckOutcome(input: {
  readonly packetPresent: boolean;
  readonly claimed: string | null;
  readonly independent: { readonly value: string; readonly source: string } | null;
  readonly missionBarPass: boolean;
}): FactCheckOutcome {
  if (!input.packetPresent) {
    return {
      status: "blocked",
      verdict: "fail",
      correction: null,
      summary: "Dropped. The packet or its evidence was missing. No send-back.",
    };
  }
  if (!input.independent) {
    return {
      status: "completed",
      verdict: "fail",
      correction: null,
      summary: "Unverified. No independent source. Re-reading the Researcher is not enough.",
    };
  }
  const claimed = input.claimed?.trim() ?? "";
  const correction =
    claimed.length > 0 && claimed !== input.independent.value
      ? { field: "reading", correctedValue: input.independent.value, source: input.independent.source }
      : null;
  if (!input.missionBarPass) {
    return {
      status: "completed",
      verdict: "fail",
      correction,
      summary: correction
        ? `Corrected ${correction.field} to ${correction.correctedValue} from ${correction.source}. Mission bar failed.`
        : "Mission bar failed. No send-back.",
    };
  }
  return {
    status: "completed",
    verdict: "pass",
    correction,
    summary: correction
      ? `Corrected ${correction.field} to ${correction.correctedValue} from ${correction.source}. Mission bar passed.`
      : "Independent source agreed. Mission bar passed.",
  };
}

/** QC judges. It does not find a setup and it does not correct a number. */
export function qcStageVerdict(input: { readonly rulesPass: boolean; readonly brokenGate: boolean }): {
  readonly verdict: "pass" | "fail";
  readonly summary: string;
} {
  if (input.brokenGate || !input.rulesPass) {
    return {
      verdict: "fail",
      summary: "FAIL. A gate broke on the verified numbers. QC did not correct or fill a value.",
    };
  }
  return { verdict: "pass", summary: "PASS. Required fields and blocking gates cleared. QC did not change a number." };
}

export type ImprovementRoute =
  | { readonly from: "senior_technical_analyst_1"; readonly to: "muse"; readonly note: string }
  | { readonly from: "muse"; readonly to: "chief_of_staff"; readonly note: string }
  | { readonly action: "delete_copy" };

/** Analyst 1 goes up to the Advisor. The Advisor goes back to the Chief only. */
export function routeImprovement(
  from: "senior_technical_analyst_1" | "muse",
  note: string | null,
): ImprovementRoute {
  const text = note?.trim() ?? "";
  if (!text) return { action: "delete_copy" };
  if (from === "senior_technical_analyst_1") return { from, to: "muse", note: text };
  return { from: "muse", to: "chief_of_staff", note: text };
}

/** The Chief validates. The app then stores the amendment as data. */
export function chiefAppliesAmendment(input: { readonly note: string; readonly chiefPass: boolean }): {
  readonly applied: boolean;
  readonly amendment: { readonly note: string; readonly armed: false; readonly placesOrders: false } | null;
} {
  const note = input.note.trim();
  if (!input.chiefPass || note.length === 0) return { applied: false, amendment: null };
  return { applied: true, amendment: { note, armed: false, placesOrders: false } };
}

function record(
  status: StageRecord["status"],
  at: string,
  summary: string,
  done: boolean,
): StageRecord {
  return {
    status,
    started_at: at,
    completed_at: done ? at : null,
    summary,
    metrics: {},
  };
}

/**
 * Stages actually recorded for one scan. A failed scan forces a verdict.
 * In-app stages do not stay pending. The Advisor stays pending until the
 * external review returns; the setups are already decided at the Chief.
 */
export function executedStages(
  at: string,
  input: { readonly complete: boolean; readonly failed: boolean },
  blank: StageMap,
): StageMap {
  const stages: StageMap = { ...blank };
  if (input.failed || !input.complete) {
    stages.research = record("failed", at, "Researcher could not finish the packet. Verdict forced to FAIL.", true);
    stages.fact_check = record("not_applicable", at, "No packet to verify.", true);
    stages.qc = record("not_applicable", at, "No verified setup to judge.", true);
    stages.chief_of_staff = record("failed", at, "Chief of Staff forced FAIL. The cycle does not end undecided.", true);
    stages.senior_technical_analyst_1 = record("not_applicable", at, "No Chief pass to review.", true);
  } else {
    stages.research = record(
      "completed",
      at,
      "Researcher built the packet from the public read. Each indicator keeps value, source, timestamp, and interpretation. Missing values stay blank.",
      true,
    );
    stages.fact_check = record(
      "completed",
      at,
      "Fact Checker verified numbers against the independent public read. A present wrong value is corrected here. No send-back.",
      true,
    );
    stages.qc = record(
      "completed",
      at,
      "QC judged the verified setup. PASS or FAIL. QC does not find setups and does not correct a value.",
      true,
    );
    stages.chief_of_staff = record(
      "completed",
      at,
      "Chief of Staff reviewed the stages. Only a setup that cleared each of them is offered and filed now.",
      true,
    );
    stages.senior_technical_analyst_1 = record(
      "completed",
      at,
      "Senior Technical Analyst 1 reviewed the Chief pass. An improvement routes to the Senior Technical Advisor only.",
      true,
    );
  }
  stages.muse = record(
    "pending",
    at,
    "Senior Technical Advisor has the external copy. An improvement returns to the Chief of Staff only. No improvement deletes that copy.",
    false,
  );
  return forceInAppVerdicts(stages, at);
}

/** A stalled in-app stage is forced to a verdict. The cycle does not stay open on it. */
export function forceInAppVerdicts(stages: StageMap, at: string): StageMap {
  const next = { ...stages };
  for (const id of IN_APP_STAGES) {
    const stage = next[id];
    if (stage.status === "pending" || stage.status === "running" || stage.status === "awaiting") {
      next[id] = record("failed", at, "Verdict forced. A stage does not stay undecided.", true);
    }
  }
  return next;
}

export function stageWasDecided(stages: StageMap, id: ThinkTankStageId): boolean {
  return stages[id].status !== "pending" && stages[id].status !== "running" && stages[id].status !== "awaiting";
}
