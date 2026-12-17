/**
 * In-app bell stages. A stage is completed only after that stage runs.
 * The Chief files an offering only when research, fact check, and QC cleared.
 * Analyst 1 reviews what reached it and does not hold the offering.
 * Nothing here places an order.
 */
import type { StageMap, StageRecord, StageStatus } from "@/domain/muse-qc";
import { emptyStages } from "@/domain/muse-qc";
import { advisorAfterBell } from "@/domain/pipeline-roles";

export interface StageOutcome {
  readonly ran: boolean;
  readonly status: StageStatus;
  readonly summary: string;
}

export interface ClearedSetup {
  readonly findingKey: string;
  readonly title: string;
  readonly rationale: string;
  readonly asset: string;
  readonly pair: string;
  readonly price: number | null;
  readonly stop: number | null;
  readonly target: number | null;
}

export interface ScanStageFacts {
  readonly researchRan: boolean;
  readonly pairsRead: number;
  readonly factChecked: number;
  readonly factUnverified: number;
  readonly factCorrected: number;
  readonly qcChecked: number;
  readonly qcFailed: number;
  readonly cleared: readonly ClearedSetup[];
  /** True only when the Intern freshness check ran for this slot. */
  readonly internRan: boolean;
  /** True only when a cleared setup had sizing computed from its price and stop. */
  readonly sizingApplied: boolean;
}

/** One pair's stored gate for a bell slot. The Chief reads every pair, not the latest batch. */
export interface StoredPairGate {
  readonly asset: string;
  readonly pair: string;
  readonly researchRan: boolean;
  readonly fact: "keep" | "correct" | "unverified" | null;
  readonly qc: "pass" | "fail" | null;
  readonly internRan: boolean;
  readonly sizingApplied: boolean;
  readonly cleared: ClearedSetup | null;
}

export function emptyScanFacts(): ScanStageFacts {
  return {
    researchRan: false,
    pairsRead: 0,
    factChecked: 0,
    factUnverified: 0,
    factCorrected: 0,
    qcChecked: 0,
    qcFailed: 0,
    cleared: [],
    internRan: false,
    sizingApplied: false,
  };
}

/** Fold every stored pair in the slot. A later batch does not drop an earlier clear. */
export function assembleFactsFromPairGates(rows: readonly StoredPairGate[]): ScanStageFacts {
  const cleared = rows.flatMap((row) => (row.cleared ? [row.cleared] : []));
  const factRows = rows.filter((row) => row.fact !== null);
  return {
    researchRan: rows.some((row) => row.researchRan),
    pairsRead: rows.filter((row) => row.researchRan).length,
    factChecked: factRows.length,
    factUnverified: factRows.filter((row) => row.fact === "unverified").length,
    factCorrected: factRows.filter((row) => row.fact === "correct").length,
    qcChecked: rows.filter((row) => row.qc !== null).length,
    qcFailed: rows.filter((row) => row.qc === "fail").length,
    cleared,
    internRan: rows.some((row) => row.internRan),
    sizingApplied: rows.some((row) => row.sizingApplied),
  };
}

/** Pairs still missing a stored reading or a stored gate. An ungated row is not finished. */
export function pairsStillToScan(
  watchlist: readonly string[],
  storedAssets: readonly string[],
  gatedAssets: readonly string[],
): string[] {
  const stored = new Set(storedAssets);
  const gated = new Set(gatedAssets);
  return watchlist.filter((asset) => !stored.has(asset) || !gated.has(asset));
}

/**
 * The slot is complete only when every watchlist pair is stored and gated.
 * Facts always come from the stored gates, including when the resume finds
 * every pair already stored. Empty gates stay empty and do not mark the Intern done.
 */
export function storedSlotResult(
  watchlist: readonly string[],
  storedAssets: readonly string[],
  gates: readonly StoredPairGate[],
): { readonly todo: readonly string[]; readonly complete: boolean; readonly facts: ScanStageFacts } {
  const todo = pairsStillToScan(
    watchlist,
    storedAssets,
    gates.map((gate) => gate.asset),
  );
  return {
    todo,
    complete: watchlist.length > 0 && todo.length === 0,
    facts: assembleFactsFromPairGates(gates),
  };
}

/** Completed is refused when the stage did not run. */
export function stageRecord(at: string, outcome: StageOutcome): StageRecord {
  const status: StageStatus = outcome.ran ? outcome.status : outcome.status === "completed" ? "pending" : outcome.status;
  const finished =
    outcome.ran &&
    (status === "completed" || status === "failed" || status === "blocked" || status === "not_applicable" || status === "returned_for_revision");
  return {
    status,
    started_at: outcome.ran ? at : null,
    completed_at: finished ? at : null,
    summary: outcome.summary,
    metrics: {},
  };
}

export function runAnalystReview(setups: readonly Pick<ClearedSetup, "asset" | "price" | "stop" | "target">[]): StageOutcome {
  if (setups.length === 0) {
    return {
      ran: true,
      status: "not_applicable",
      summary: "No setup reached Senior Technical Analyst 1. The stage does not hold the offering or the bell.",
    };
  }
  const missing = setups.filter((setup) => setup.price === null || setup.stop === null || setup.target === null);
  if (missing.length > 0) {
    return {
      ran: true,
      status: "failed",
      summary: `Reviewed ${setups.length} setups. ${missing.map((setup) => setup.asset).join(", ")} missing price, stop, or target. Improvements stay with the Advisor and do not hold the offering.`,
    };
  }
  return {
    ran: true,
    status: "completed",
    summary: `Reviewed ${setups.map((setup) => setup.asset).join(", ")}. Improvements route to the Senior Technical Advisor only.`,
  };
}

export function runChiefReview(facts: ScanStageFacts): { readonly pass: boolean; readonly outcome: StageOutcome } {
  if (!facts.researchRan) {
    return {
      pass: false,
      outcome: { ran: false, status: "pending", summary: "Chief of Staff did not review because the scan did not run." },
    };
  }
  const factCleared = facts.factChecked > 0 && facts.factUnverified < facts.factChecked;
  const qcCleared = facts.qcChecked > 0 && facts.cleared.length > 0;
  const pass = factCleared && qcCleared;
  return {
    pass,
    outcome: {
      ran: true,
      status: "completed",
      summary: pass
        ? `Chief pass. ${facts.cleared.length} setups cleared research, an independent fact check, and QC.`
        : `Chief reviewed the scan. ${facts.cleared.length} setups cleared every gating stage, so nothing is offered.`,
    },
  };
}

export function assembleBellStages(at: string, facts: ScanStageFacts): {
  readonly stages: StageMap;
  readonly chiefPass: boolean;
  readonly analystReviewed: boolean;
} {
  const research: StageOutcome = facts.researchRan
    ? { ran: true, status: "completed", summary: `Research read ${facts.pairsRead} pairs.` }
    : { ran: false, status: "pending", summary: "Research did not run." };
  const fact: StageOutcome =
    facts.factChecked > 0
      ? {
          ran: true,
          status: facts.factUnverified === facts.factChecked ? "failed" : "completed",
          summary: `Fact Checker used an independent source on ${facts.factChecked} pairs, corrected ${facts.factCorrected}, and left ${facts.factUnverified} unverified.`,
        }
      : facts.researchRan
        ? { ran: true, status: "failed", summary: "Fact Checker had no pair to check." }
        : { ran: false, status: "pending", summary: "Fact Checker did not run." };
  const qc: StageOutcome =
    facts.qcChecked > 0
      ? {
          ran: true,
          status: "completed",
          summary: `QC gated ${facts.qcChecked} pairs. ${facts.qcFailed} failed and were not offered.`,
        }
      : facts.researchRan
        ? { ran: true, status: "failed", summary: "QC did not receive a fact-checked pair." }
        : { ran: false, status: "pending", summary: "QC did not run." };
  const chief = runChiefReview(facts);
  const analyst = runAnalystReview(facts.cleared);
  const advisor = advisorAfterBell();
  const intern: StageOutcome = facts.internRan
    ? {
        ran: true,
        status: "completed",
        summary: "The Intern checked feed freshness before the Researcher read the pairs.",
      }
    : { ran: false, status: "pending", summary: "The Intern did not run." };
  const stages = emptyStages();
  stages.intern = stageRecord(at, intern);
  stages.research = stageRecord(at, research);
  stages.fact_check = stageRecord(at, fact);
  stages.qc = stageRecord(at, qc);
  stages.chief_of_staff = stageRecord(at, chief.outcome);
  stages.senior_technical_analyst_1 = stageRecord(at, analyst);
  stages.muse = {
    status: advisor.status,
    started_at: null,
    completed_at: null,
    summary: advisor.summary,
    metrics: { holdsOffering: 0, holdsBell: 0 },
  };
  return {
    stages,
    chiefPass: chief.pass,
    analystReviewed: analyst.ran && analyst.status === "completed",
  };
}

export function mergeOfferingAmendment(
  payload: unknown,
  amendment: { readonly version: number; readonly note: string; readonly at: string; readonly role: string },
): Record<string, unknown> {
  const base =
    payload && typeof payload === "object" && !Array.isArray(payload) ? { ...(payload as Record<string, unknown>) } : {};
  const prior = Array.isArray(base["amendments"]) ? base["amendments"] : [];
  return {
    ...base,
    amendments: [
      ...prior,
      {
        version: amendment.version,
        note: amendment.note,
        at: amendment.at,
        role: amendment.role,
        placesOrders: false,
        paperArmed: false,
        liveArmed: false,
      },
    ],
  };
}
