/**
 * Chief pass filing. A pass files immediately for paper and live presentation.
 * The holder is not an approval step. The file cannot be armed and the
 * execution mode stays paper, so the row cannot place an order.
 */

export type ImprovementSeat = "senior_technical_analyst_1" | "senior_technical_advisor";

/** Analyst 1 routes up to the Advisor. The Advisor routes back to the Chief only. */
export function improvementRoute(seat: ImprovementSeat): "advisor" | "chief" {
  return seat === "senior_technical_analyst_1" ? "advisor" : "chief";
}

export interface FiledSetup {
  readonly findingKey: string;
  readonly title: string;
  readonly setup: {
    readonly rationale: string;
    readonly payload: unknown;
    readonly armed: false;
    readonly mode: "paper";
    readonly paperOnly: true;
    readonly books: readonly ["paper", "live"];
  };
  readonly armed: false;
  readonly mode: "paper";
  readonly paperOnly: true;
  readonly books: readonly ["paper", "live"];
  readonly offerPaper: true;
  readonly offerLive: true;
}

export function chiefPassFiling(input: { readonly findingKey: string; readonly title: string; readonly rationale: string; readonly payload: unknown }): {
  readonly status: "filed";
  readonly holderApprovalRequired: false;
  readonly summary: string;
  readonly file: FiledSetup;
  readonly museCopy: { readonly status: "muse_review"; readonly title: string };
} {
  return {
    status: "filed",
    holderApprovalRequired: false,
    summary: "Filed on the Chief pass for paper and live presentation. No holder approval. Not armed.",
    file: {
      findingKey: input.findingKey,
      title: input.title,
      armed: false,
      mode: "paper",
      paperOnly: true,
      books: ["paper", "live"],
      offerPaper: true,
      offerLive: true,
      setup: {
        rationale: input.rationale,
        payload: input.payload,
        armed: false,
        mode: "paper",
        paperOnly: true,
        books: ["paper", "live"],
      },
    },
    museCopy: { status: "muse_review", title: `Senior Technical Advisor review: ${input.title}`.slice(0, 200) },
  };
}

/** An empty Muse note deletes the review copy. A note is an amendment proposal, not an automatic write. */
export function museCopyDecision(improvement: string | null): { readonly action: "propose_amendment"; readonly note: string } | { readonly action: "delete_copy" } {
  const note = improvement?.trim() ?? "";
  if (!note) return { action: "delete_copy" };
  return { action: "propose_amendment", note };
}

export function chiefAmendmentProblem(input: { readonly armed?: boolean; readonly mode?: string; readonly paperOnly?: boolean; readonly note: string }): string | null {
  if (input.armed === true) return "A filed setup cannot be armed.";
  if (input.mode !== undefined && input.mode !== "paper") return "A filed setup stays paper.";
  if (input.paperOnly === false) return "Paper-only cannot be cleared.";
  if (input.note.trim().length === 0 || input.note.length > 4000) return "The amendment note is missing.";
  return null;
}
