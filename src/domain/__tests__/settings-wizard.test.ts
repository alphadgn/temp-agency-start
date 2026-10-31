import { describe, expect, it } from "vitest";
import { changedFields, fieldProblem, stepOf, stepProblems, wizardSteps } from "@/domain/settings-wizard";
import { PULLBACK_CAP_PARAMS, PULLBACK_PARAMS, REENTRY_PARAMS } from "@/domain/strategy-params";
import { hedgeParamSpecs } from "@/domain/hedge-point-params";

describe("guided settings flow", () => {
  it("runs Entry signal -> Size & caps -> Exits -> Order type -> Optional filters -> Review & save", () => {
    expect(wizardSteps(REENTRY_PARAMS).map((s) => s.id)).toEqual(["signal", "caps", "exit", "order", "optional", "review"]);
  });
  it("puts every setting in exactly one step: nothing is removed", () => {
    for (const specs of [REENTRY_PARAMS, [...PULLBACK_PARAMS, ...PULLBACK_CAP_PARAMS], hedgeParamSpecs({ variant: "full", venue: "kraken" })]) {
      const placed = wizardSteps(specs).flatMap((s) => s.specs.map((x) => x.key));
      expect(placed.sort()).toEqual(specs.map((s) => s.key).sort());
    }
  });
  it("stop, trailing and take-profit share the Exits step; order type has its own", () => {
    const by = (k: string) => stepOf(REENTRY_PARAMS.find((s) => s.key === k)!);
    expect([by("stop_loss_pct"), by("trailing_stop_pct"), by("take_profit_pct")]).toEqual(["exit", "exit", "exit"]);
    expect(by("entry_order_type")).toBe("order");
    expect(by("max_spread_bps")).toBe("optional");
  });
  it("a required answer must be given, in range, before moving on", () => {
    const stake = REENTRY_PARAMS.find((s) => s.key === "max_stake_usd")!;
    expect(fieldProblem(stake, "")).toContain("required");
    expect(fieldProblem(stake, "4")).toBeNull();
    const cancel = REENTRY_PARAMS.find((s) => s.key === "cancel_after_bars")!;
    expect(fieldProblem(cancel, "2.5")).toContain("whole number");
    expect(fieldProblem(cancel, "51")).toContain("at most 50");
    const optional = REENTRY_PARAMS.find((s) => s.key === "max_spread_bps")!;
    expect(fieldProblem(optional, "")).toBeNull();
    const caps = wizardSteps(REENTRY_PARAMS).find((s) => s.id === "caps")!;
    expect(stepProblems(caps, { max_stake_usd: "", max_shares: "1", daily_cap_usd: "20" }).some((p) => p.includes("required"))).toBe(true);
  });
  it("review lists only what changed", () => {
    const specs = REENTRY_PARAMS.filter((s) => ["max_stake_usd", "stop_loss_pct"].includes(s.key));
    expect(changedFields(specs, { max_stake_usd: "4", stop_loss_pct: "3.5" }, { max_stake_usd: "4", stop_loss_pct: "2" })).toEqual([{ label: "Stop-loss", from: "3.5", to: "2" }]);
  });
});
