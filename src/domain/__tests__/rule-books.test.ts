import { describe, expect, it } from "vitest";

import { ruleBookBody } from "@/domain/rule-books";
import { RULE_BOOK_SLOTS } from "@/domain/researcher-standard";

describe("rule books", () => {
  it("lists the six jobs in order, each with a written body", () => {
    expect(RULE_BOOK_SLOTS.map((slot) => slot.title)).toEqual([
      "Researcher",
      "Fact Checker",
      "QC",
      "Chief of Staff",
      "Senior Technical Analyst 1",
      "Senior Technical Advisor",
    ]);
    for (const slot of RULE_BOOK_SLOTS) {
      expect(slot.written).toBe(true);
      expect(ruleBookBody(slot.id)?.length ?? 0).toBeGreaterThan(40);
    }
    expect(ruleBookBody("fact_checker")).toContain("correct");
    expect(ruleBookBody("qc")).toContain("never corrects");
    expect(ruleBookBody("qc")).toContain("PASS or FAIL");
    expect(ruleBookBody("chief_of_staff")).toContain("He runs the pipeline");
    expect(ruleBookBody("senior_technical_analyst_1")).toContain("Senior Technical Advisor only");
    expect(ruleBookBody("senior_technical_advisor")).toContain("after the bell");
    expect(ruleBookBody("missing")).toBeNull();
  });
});
