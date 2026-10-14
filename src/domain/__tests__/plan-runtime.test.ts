import { describe, expect, it } from "vitest";
import { DEFAULT_PLAN, effectiveRole, soloInfoStep, withAuthority, type RosterPlan } from "@/domain/plan";
import { pendingPromotion, signPromotions, grantFromEarned } from "@/domain/promotion-sign";
import type { EmploymentEvent, PromotionGrantedEvent } from "@/domain/events";

const team = (roles: RosterPlan["roles"]): RosterPlan => ({ ...DEFAULT_PLAN, mode: "team", roles });

describe("effectiveRole", () => {
  it("solo: every TEMP trades", () => {
    expect(effectiveRole({ ...DEFAULT_PLAN, mode: "solo", roles: { 5: "research" } }, 5).trades).toBe(true);
  });
  it("team: research and training never trade", () => {
    for (const r of ["research", "training"] as const) {
      const e = effectiveRole(team({ 7: r }), 7);
      expect(e.trades).toBe(false);
      expect(e.reason).toMatch(/never places orders/);
    }
  });
  it("team: the trading desks (Research II, Copilot, The Floor) and auto trade", () => {
    for (const r of ["research_ii", "copilot", "floor"] as const) {
      expect(effectiveRole(team({ 7: r }), 7).trades).toBe(true);
    }
    expect(effectiveRole(team({}), 7).trades).toBe(true);
  });
});

describe("soloInfoStep", () => {
  const solo = (infoPolicy: "ask" | "auto"): RosterPlan => ({ ...DEFAULT_PLAN, mode: "solo", infoPolicy });
  it("Ask: stays and raises a notice", () => {
    expect(soloInfoStep({ plan: solo("ask"), needsInfo: true, openPositions: 0, lastAction: null })).toBe("needs_info");
  });
  it("Auto with a flat book: leaves for research, back next run", () => {
    expect(soloInfoStep({ plan: solo("auto"), needsInfo: true, openPositions: 0, lastAction: null })).toBe("research");
    expect(soloInfoStep({ plan: solo("auto"), needsInfo: true, openPositions: 0, lastAction: "research" })).toBe("trade");
  });
  it("never leaves with an open position", () => {
    expect(soloInfoStep({ plan: solo("auto"), needsInfo: true, openPositions: 1, lastAction: null })).toBe("hold");
    expect(soloInfoStep({ plan: solo("ask"), needsInfo: true, openPositions: 2, lastAction: null })).toBe("hold");
  });
  it("trades when it needs nothing", () => {
    expect(soloInfoStep({ plan: solo("auto"), needsInfo: false, openPositions: 0, lastAction: null })).toBe("trade");
  });
});

describe("withAuthority: Automatic and autonomous are one switch", () => {
  it("Automatic on means autonomous; off means countersign and clears the agreement", () => {
    const agreed: RosterPlan = { ...DEFAULT_PLAN, tradeAuthority: "autonomous", authorityAgreedAt: 1 };
    expect(withAuthority(agreed, false)).toMatchObject({ tradeAuthority: "countersign", authorityAgreedAt: null });
    expect(withAuthority(DEFAULT_PLAN, true).tradeAuthority).toBe("autonomous");
  });
});

describe("who signs promotions", () => {
  const grant: PromotionGrantedEvent = { id: "p", at: 1, tempId: 3, type: "promotion_granted", from: "intern", to: "analyst", evidence: ["A"] };
  it("auto-countersign on: granted as before", () => {
    expect(signPromotions([grant], true)).toEqual({ events: [grant], granted: true });
  });
  it("off: becomes an earned promotion that waits", () => {
    const r = signPromotions([grant], false);
    expect(r.granted).toBe(false);
    expect(r.events[0]!.type).toBe("promotion_earned");
    const pending = pendingPromotion(3, r.events as EmploymentEvent[]);
    expect(pending?.to).toBe("analyst");
    const after = [...r.events, grantFromEarned(pending!, 2, "g")] as EmploymentEvent[];
    expect(pendingPromotion(3, after)).toBeNull();
  });
});
