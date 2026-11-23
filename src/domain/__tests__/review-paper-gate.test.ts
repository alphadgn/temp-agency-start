import { describe, expect, it } from "vitest";
import { canStagePaper, paperReviewGate } from "@/domain/review-qc";
const now = Date.parse("2026-11-23T16:51:00Z");
const review = { risks: [], adjustments: [{}], dataGaps: [], dropped: [] };
const summary = (count: unknown) => ({ last30Days: { closedTrades: { count } } });
describe("paper staging QC allowlist", () => {
  it.each(["PASSED", "PASSED WITH CAUTION"])("allows %s", verdict => expect(canStagePaper(verdict)).toBe(true));
  it.each(["FAILED", "BLOCKED", "passed", "CAUTION", "", null, undefined])("rejects %s", verdict => expect(canStagePaper(verdict)).toBe(false));
  it("recomputes PASSED from stored review inputs", () => expect(paperReviewGate(review, summary(20), new Date(now).toISOString(), now).ok).toBe(true));
  it("permits PASSED WITH CAUTION without granting live authority", () => expect(paperReviewGate(review, summary(14), new Date(now).toISOString(), now)).toEqual({ ok: true }));
  it("blocks FAILED even when the review has an actionable suggestion", () => expect(paperReviewGate({ ...review, dataGaps: [1, 2, 3] }, summary(20), new Date(now).toISOString(), now).ok).toBe(false));
  it("blocks missing summary", () => expect(paperReviewGate(review, null, new Date(now).toISOString(), now).ok).toBe(false));
  it.each([-1, 2.5, NaN, "20"])("blocks invalid trade count %s", n => expect(paperReviewGate(review, summary(n), new Date(now).toISOString(), now).ok).toBe(false));
  it("expires after 24 hours", () => expect(paperReviewGate(review, summary(20), new Date(now - 86_400_001).toISOString(), now).ok).toBe(false));
  it("blocks invalid or future timestamps", () => {
    expect(paperReviewGate(review, summary(20), "invalid", now).ok).toBe(false);
    expect(paperReviewGate(review, summary(20), new Date(now + 1).toISOString(), now).ok).toBe(false);
  });
});