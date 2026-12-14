/**
 * In-app pipeline roles. The Intern pulls and freshness-checks the feeds and
 * hands them to the Researcher; the Intern forms no trade idea. Fact Checker may correct from an independent source.
 * QC never corrects a value. Analyst 1 routes up to the Advisor. The Advisor
 * routes back to the Chief or deletes an empty copy. Offering does not wait
 * on Analyst 1 or the Advisor. Nothing here places an order.
 */

export type PipelineRole =
  | "intern"
  | "researcher"
  | "fact_checker"
  | "qc"
  | "chief_of_staff"
  | "senior_technical_analyst_1"
  | "senior_technical_advisor";

export interface FactCheckDecision {
  readonly action: "keep" | "correct" | "unverified";
  readonly value: string | null;
  readonly source: string | null;
}

/**
 * A re-read of the Researcher's own source is not an independent check.
 * A present value is corrected only when a different source supplies one.
 */
export function factCheckerOnDisagreement(input: {
  readonly recorded: string;
  readonly recomputedFromSameSource: string;
  readonly independent: string | null;
  readonly independentSource: string | null;
}): FactCheckDecision {
  const independent = input.independent?.trim() ?? "";
  if (!independent || !input.independentSource?.trim()) {
    if (input.recorded === input.recomputedFromSameSource) return { action: "keep", value: null, source: null };
    return { action: "unverified", value: null, source: null };
  }
  if (independent === input.recorded) return { action: "keep", value: null, source: null };
  return { action: "correct", value: independent, source: input.independentSource.trim() };
}

/** QC returns PASS or FAIL. It has no field for a corrected value. */
export function qcVerdict(input: { readonly gateBroken: boolean }): { readonly verdict: "pass" | "fail" } {
  return { verdict: input.gateBroken ? "fail" : "pass" };
}

export function routeImprovement(
  from: "senior_technical_analyst_1" | "senior_technical_advisor",
  note: string,
):
  | { readonly to: "senior_technical_advisor"; readonly note: string }
  | { readonly to: "chief_of_staff"; readonly note: string }
  | { readonly action: "delete_copy" } {
  const text = note.trim();
  if (from === "senior_technical_analyst_1") {
    return { to: "senior_technical_advisor", note: text };
  }
  if (!text) return { action: "delete_copy" };
  return { to: "chief_of_staff", note: text };
}

export interface StageVerdict {
  readonly status: "completed" | "failed" | "not_applicable";
  readonly summary: string;
  readonly holdsOffering: false;
  readonly holdsBell: false;
}

/** A stalled Analyst 1 is forced to a verdict. The offering and the bell stay on schedule. */
export function forceAnalystVerdict(stalled: boolean): StageVerdict {
  if (stalled) {
    return {
      status: "failed",
      summary: "Forced verdict. A stalled Senior Technical Analyst 1 does not hold the Chief-pass offering or the bell.",
      holdsOffering: false,
      holdsBell: false,
    };
  }
  return {
    status: "completed",
    summary: "Senior Technical Analyst 1 finished inside the scan window. Improvements route to the Senior Technical Advisor only.",
    holdsOffering: false,
    holdsBell: false,
  };
}

export function advisorAfterBell(): StageVerdict {
  return {
    status: "not_applicable",
    summary: "Senior Technical Advisor is external. The review lands after the bell and does not gate the offering or the presentation.",
    holdsOffering: false,
    holdsBell: false,
  };
}
