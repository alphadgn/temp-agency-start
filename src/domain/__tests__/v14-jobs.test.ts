import { describe, expect, it } from "vitest";
import { jobExecutionMode } from "@/domain/jobs";
describe("v14 placing jobs", () => {
  it.each(["J-PAP-01", "J-PAP-02", "J-COP-01", "J-COP-02", "J-FLR-01"])("%s is paper only Analyst through Senior", (job) => {
    for (const rank of ["analyst", "junior_trader", "trader", "senior_trader"] as const) expect(jobExecutionMode(job, rank)).toBe("paper");
    expect(jobExecutionMode(job, "intern")).toBeNull();
  });
});