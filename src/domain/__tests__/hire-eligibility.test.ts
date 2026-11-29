import { describe, expect, it } from "vitest";
import { availableHireIds } from "../hire-eligibility";

describe("employment blocks repeat hiring", () => {
  const employed = new Map([[25, "research_ii"]]);
  it("refuses employed TEMP #0025", () => {
    expect(availableHireIds([25], employed)).toEqual([]);
  });
  it("Select all includes only available TEMPs", () => {
    expect(availableHireIds([25, 26, 27], employed)).toEqual([26, 27]);
  });
  it("removes an employed TEMP from a restored selection", () => {
    expect(availableHireIds([25, 26], employed)).toEqual([26]);
  });
  it("permits hiring after the active employment ends", () => {
    expect(availableHireIds([25], new Map())).toEqual([25]);
  });
  it("never mutates existing employment", () => {
    availableHireIds([25], employed);
    expect([...employed]).toEqual([[25, "research_ii"]]);
  });
});