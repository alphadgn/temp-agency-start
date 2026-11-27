/** Preserve original indexes: stored decisions and research are bound to them. */
export function visibleReviewAdjustments<T>(
  adjustments: readonly T[],
  decisions: readonly { suggestion_index: number; action: string }[],
): { suggestion: T; index: number }[] {
  const rejected = new Set(decisions.filter((d) => d.action === "reject").map((d) => d.suggestion_index));
  return adjustments.map((suggestion, index) => ({ suggestion, index })).filter(({ index }) => !rejected.has(index));
}