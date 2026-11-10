import { describe, expect, it } from "vitest";
import { defaultStyleRules, styleRulesProblem, styleRoute, STYLE_MODES } from "@/domain/style-rules";

describe("hire style rules (v5 venues)", () => {
  it("margin allows 1x and caps at 5x", () => {
    const m = defaultStyleRules("margin");
    expect(styleRulesProblem({ ...m, leverage: 1 })).toBeNull();
    expect(styleRulesProblem({ ...m, leverage: 5 })).toBeNull();
    expect(styleRulesProblem({ ...m, leverage: 6 })).toMatch(/5x/);
  });
  it("wallet margin only on Ethereum, Base, Arbitrum", () => {
    expect(styleRulesProblem({ ...defaultStyleRules("margin"), chain: "robinhood_chain" })).toMatch(/Ethereum/);
  });
  it("futures go to Kraken and options to Robinhood with no app cap", () => {
    const f = defaultStyleRules("futures");
    expect(styleRoute(f)).toBe("handoff_kraken");
    expect(styleRulesProblem({ ...f, leverage: 20 })).toBeNull();
    const o = { ...defaultStyleRules("options"), optionsApproved: true, leverage: 20 };
    expect(styleRoute(o)).toBe("handoff_robinhood");
    expect(styleRulesProblem(o)).toBeNull();
  });
  it("options need Robinhood options approval", () => {
    expect(styleRulesProblem(defaultStyleRules("options"))).toMatch(/approval/);
  });
  it("wallet perps blocked for US and unknown location; Kraken perps capped at 5x", () => {
    const w = { ...defaultStyleRules("perps"), mode: "wallet" as const, chain: "base" as const };
    expect(styleRulesProblem(w, "US")).toMatch(/blocked/);
    expect(styleRulesProblem(w, "PR")).toMatch(/blocked/);
    expect(styleRulesProblem(w, null)).toMatch(/blocked/);
    expect(styleRulesProblem({ ...defaultStyleRules("perps"), leverage: 6 })).toMatch(/5x/);
  });
  it("futures and options never offer Kraken or Robinhood direct modes", () => {
    expect(STYLE_MODES.futures).toEqual(["wallet"]);
    expect(STYLE_MODES.options).toEqual(["wallet"]);
  });
  it("perps defaults to Kraken and refuses Robinhood or non-US wallet execution", () => {
    expect(defaultStyleRules("perps").mode).toBe("kraken");
    expect(STYLE_MODES.perps).toEqual(["kraken", "wallet"]);
    expect(styleRulesProblem({ ...defaultStyleRules("perps"), mode: "robinhood" }, "GB")).not.toBeNull();
    expect(styleRulesProblem({ ...defaultStyleRules("perps"), mode: "wallet", chain: "base" }, "GB")).toMatch(/Kraken only/);
  });
  it("Kraken perps saves both slider endpoints 1x and 5x", () => {
    for (const leverage of [1, 5]) expect(styleRulesProblem({ ...defaultStyleRules("perps"), leverage }, "US")).toBeNull();
  });
});
