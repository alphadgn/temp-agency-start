/**
 * Chief pass filing. A pass is offered immediately for both the paper book
 * and the live presentation. The file cannot be armed and places no order.
 * The holder is not an approval step.
 */

export interface FiledSetup {
  readonly findingKey: string;
  readonly title: string;
  readonly setup: {
    readonly rationale: string;
    readonly payload: unknown;
    readonly armed: false;
    readonly mode: "paper";
    readonly paperOnly: true;
    readonly offeredBooks: "paper_and_live";
    readonly placesOrders: false;
  };
  readonly armed: false;
  readonly mode: "paper";
  readonly paperOnly: true;
  readonly offeredBooks: "paper_and_live";
  readonly placesOrders: false;
  readonly listing: "current";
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
    summary: "Filed on the Chief pass. No holder approval.",
    file: {
      findingKey: input.findingKey,
      title: input.title,
      armed: false,
      mode: "paper",
      paperOnly: true,
      offeredBooks: "paper_and_live",
      placesOrders: false,
      listing: "current",
      setup: {
        rationale: input.rationale,
        payload: input.payload,
        armed: false,
        mode: "paper",
        paperOnly: true,
        offeredBooks: "paper_and_live",
        placesOrders: false,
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
