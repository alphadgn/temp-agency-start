import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client.server", () => ({}));
import { normalizePlan } from "@/lib/agency-plan.server";
import { DEFAULT_PLAN, mayLeaveDeskForResearch } from "@/domain/plan";

describe("normalizePlan", () => {
  it("returns defaults for empty or junk", () => {
    expect(normalizePlan(null)).toEqual(DEFAULT_PLAN);
    expect(normalizePlan({ mode: "x", infoPolicy: 3 })).toEqual(DEFAULT_PLAN);
  });
  it("keeps a saved Auto info policy and team roles", () => {
    const p = normalizePlan({ mode: "team", infoPolicy: "auto", roles: { "25": "floor", "9999": "floor", "3": "boss" } });
    expect(p.infoPolicy).toBe("auto");
    expect(p.roles).toEqual({ 25: "floor" });
  });
  it("never returns autonomous without an agreement", () => {
    expect(normalizePlan({ tradeAuthority: "autonomous", authorityAgreedAt: null }).tradeAuthority).toBe("countersign");
    expect(normalizePlan({ tradeAuthority: "autonomous", authorityAgreedAt: 5 }).tradeAuthority).toBe("autonomous");
  });
  it("the solo guard reads the saved mode", () => {
    const p = normalizePlan({ mode: "solo" });
    expect(mayLeaveDeskForResearch({ mode: p.mode, openPositions: 1 })).toBe(false);
  });
});
