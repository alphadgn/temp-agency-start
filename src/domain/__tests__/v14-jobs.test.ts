import { describe, expect, it } from "vitest";
import { jobExecutionMode } from "@/domain/jobs";
describe("v14 placing jobs", () => {
  it.each(["J-PAP-01", "J-PAP-02", "J-COP-01", "J-COP-02", "J-FLR-01", "J-FLR-02"])("%s is paper only from Junior Trader up", (job) => {
    expect(jobExecutionMode(job, "intern")).toBeNull();
    expect(jobExecutionMode(job, "analyst")).toBeNull();
    for (const rank of ["junior_trader", "trader", "senior_trader", "floor_trader"] as const) expect(jobExecutionMode(job, rank)).toBe("paper");
  });
});