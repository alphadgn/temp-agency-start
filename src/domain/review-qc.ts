/**
 * Review QC inspection. Pure: a stored risk review plus the data the model saw
 * in, a verdict out. Fails closed: unreadable input is BLOCKED, never a pass.
 * A FAILED or BLOCKED review keeps its text but its suggestions are held: no
 * Apply and no paper study. QC never grants live authority.
 */
export type QcStatus = "pass" | "caution" | "fail" | "blocked";
export type QcVerdict = "PASSED" | "PASSED WITH CAUTION" | "FAILED" | "BLOCKED";
export interface QcCheck { readonly key: string; readonly label: string; readonly status: QcStatus; readonly detail: string }
export interface QcInspection { readonly verdict: QcVerdict; readonly score: number; readonly checks: readonly QcCheck[]; readonly holdSuggestions: boolean }

/** Exact allowlist shared by UI and server. Unknown verdicts never grant staging. */
export function canStagePaper(verdict: unknown): boolean {
  return verdict === "PASSED" || verdict === "PASSED WITH CAUTION";
}

export function paperReviewGate(review: ReviewLike, summary: unknown, createdAt: string, now = Date.now()): { ok: true } | { ok: false; reason: string } {
  const age = now - Date.parse(createdAt);
  if (!Number.isFinite(age) || age < 0 || age > 86_400_000) return { ok: false, reason: "Request a fresh review before paper staging. Reviews expire after 24 hours." };
  const qc = inspectReview(review, summary);
  return canStagePaper(qc.verdict) ? { ok: true } : { ok: false, reason: `QC inspection ${qc.verdict}. Only PASSED or PASSED WITH CAUTION suggestions can proceed to paper staging.` };
}

/** Executive thresholds. Changing one is a directive, not a tweak. */
export const QC_RULES = {
  dsrMinClosedTrades: 20,
  cautionMinClosedTrades: 5,
  maxDataGapsForPass: 0,
  maxDataGapsForCaution: 2,
  maxDroppedShare: 0.5,
  passScore: 70,
} as const;

interface ReviewLike {
  readonly risks: readonly { readonly severity: string; readonly evidence: string }[];
  readonly adjustments: readonly unknown[];
  readonly dataGaps: readonly unknown[];
  readonly dropped?: readonly unknown[];
}

function closedCount(summary: unknown): number | null {
  const s = summary as { last30Days?: { closedTrades?: { count?: unknown } } } | null;
  const c = s?.last30Days?.closedTrades?.count;
  return typeof c === "number" && Number.isSafeInteger(c) && c >= 0 ? c : null;
}

export function inspectReview(review: ReviewLike | null, summary: unknown): QcInspection {
  if (!review || summary === null || typeof summary !== "object") {
    return { verdict: "BLOCKED", score: 0, holdSuggestions: true, checks: [{ key: "input", label: "Input readable", status: "blocked", detail: "The review or the data it saw could not be read." }] };
  }
  const checks: QcCheck[] = [];
  const n = closedCount(summary);
  checks.push(n === null
    ? { key: "input", label: "Input readable", status: "blocked", detail: "Closed trade count missing from the review input." }
    : { key: "input", label: "Input readable", status: "pass", detail: "Review input parsed." });

  if (n !== null) {
    checks.push({
      key: "sample", label: "Sample relevance",
      status: n >= QC_RULES.dsrMinClosedTrades ? "pass" : "caution",
      detail: `${n} closed trades in 30 days; ${QC_RULES.dsrMinClosedTrades} needed for a deflated Sharpe check.`,
    });
  }
  const gaps = review.dataGaps.length;
  checks.push({
    key: "gaps", label: "Data completeness",
    status: gaps <= QC_RULES.maxDataGapsForPass ? "pass" : gaps <= QC_RULES.maxDataGapsForCaution ? "caution" : "fail",
    detail: `${gaps} data gap${gaps === 1 ? "" : "s"} named by the review.`,
  });
  const kept = review.adjustments.length, dropped = review.dropped?.length ?? 0, total = kept + dropped;
  const share = total === 0 ? 0 : dropped / total;
  checks.push({
    key: "viability", label: "Suggestion viability",
    status: total > 0 && kept === 0 ? "fail" : share > QC_RULES.maxDroppedShare ? "caution" : "pass",
    detail: total === 0 ? "No suggestions made." : `${kept} of ${total} suggestions passed the product-rule filter.`,
  });
  const high = review.risks.filter((r) => r.severity === "high");
  const ungrounded = high.filter((r) => !/\d/.test(r.evidence)).length;
  checks.push({
    key: "evidence", label: "Evidence grounding",
    status: ungrounded === 0 ? "pass" : "caution",
    detail: high.length === 0 ? "No high-severity risks named." : `${high.length - ungrounded} of ${high.length} high-severity risks cite a number.`,
  });

  const score = Math.max(0, 100 - checks.reduce((s, c) => s + (c.status === "caution" ? 10 : c.status === "fail" ? 40 : c.status === "blocked" ? 100 : 0), 0));
  const verdict: QcVerdict = checks.some((c) => c.status === "blocked") ? "BLOCKED"
    : checks.some((c) => c.status === "fail") || score < QC_RULES.passScore ? "FAILED"
    : checks.some((c) => c.status === "caution") ? "PASSED WITH CAUTION" : "PASSED";
  return { verdict, score, checks, holdSuggestions: verdict === "FAILED" || verdict === "BLOCKED" };
}
