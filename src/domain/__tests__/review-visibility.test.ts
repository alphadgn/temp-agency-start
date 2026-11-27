import { describe, expect, it } from "vitest";
import { visibleReviewAdjustments } from "../review-visibility";

describe("rejected recommendations", () => {
  it("removes rejected suggestions without shifting other decision indexes", () => {
    expect(visibleReviewAdjustments(["first", "second", "third"], [
      { suggestion_index: 0, action: "reject" },
      { suggestion_index: 2, action: "paper" },
    ])).toEqual([{ suggestion: "second", index: 1 }, { suggestion: "third", index: 2 }]);
  });
  it("leaves no suggestions when all are rejected", () => {
    expect(visibleReviewAdjustments(["first"], [{ suggestion_index: 0, action: "reject" }])).toEqual([]);
  });
});