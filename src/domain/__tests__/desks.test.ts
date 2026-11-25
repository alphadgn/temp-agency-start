import { describe, expect, it } from "vitest";

import { defaultHireDesk, rankReaches } from "@/domain/desks";

describe("defaultHireDesk", () => {
  it("posts newly hired Interns to Training and higher ranks to their highest eligible desk", () => {
    expect(defaultHireDesk("intern")).toBe("training");
    expect(defaultHireDesk("analyst")).toBe("research_ii");
    expect(defaultHireDesk("junior_trader")).toBe("copilot");
    expect(defaultHireDesk("trader")).toBe("copilot");
    expect(defaultHireDesk("senior_trader")).toBe("floor");
    expect(defaultHireDesk("floor_trader")).toBe("floor");
  });

  it("always returns a desk that the rank can legally reach", () => {
    for (const rank of ["intern", "analyst", "junior_trader", "trader", "senior_trader", "floor_trader"] as const) {
      expect(rankReaches(rank, defaultHireDesk(rank))).toBe(true);
    }
  });
});