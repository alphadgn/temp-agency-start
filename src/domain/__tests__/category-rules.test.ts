import { describe, expect, it } from "vitest";

import { CATEGORY_RULE_SETS, categoryForGroup, categoryOfStrategy, categoryRuleSet, categoryRulesProblem } from "@/domain/category-rules";
import { HOUSE_STOP_LOSS_PCT } from "@/domain/presets";

const spot = (o: Record<string, unknown> = {}) => ({ asset: "BTC", stop_loss_pct: null, trailing_stop_pct: null, take_profit_pct: null, max_hold_hours: null, rsi_sell_above: null, ...o });

describe("category rule sets", () => {
  it("the house stop is 3.5%", () => {
    expect(HOUSE_STOP_LOSS_PCT).toBe(3.5);
    expect(categoryRuleSet("crypto_spot").houseStopPct).toBe(3.5);
  });
  it("Kraken perps uses the 5x route cap; retired asset-group perps cannot be saved", () => {
    expect(categoryRuleSet("perps").maxLeverage).toBe(5);
    for (const category of ["metals", "energy", "indices"] as const)
      expect(categoryRulesProblem(category, [spot({ stop_loss_pct: 3.5, trailing_stop_pct: 3.5 })])).toMatch(/no connected venue/);
  });
  it("lists the eight categories, each once", () => {
    expect(CATEGORY_RULE_SETS.map((c) => c.id).sort()).toEqual(["crypto_spot", "energy", "futures", "indices", "metals", "options", "perps", "prediction"]);
  });
  it("prediction markets never use a stop-loss and are sized by fractional Kelly", () => {
    const p = categoryRuleSet("prediction");
    expect(p.stop).toBe("none");
    expect(p.sizing).toBe("fractional_kelly_within_risk_budget");
    expect(p.maxLoss).toBe("the premium paid");
  });
  it("a prediction rule without a stop is accepted; one with a stop is refused", () => {
    expect(categoryRulesProblem("prediction", [spot()])).toBeNull();
    expect(categoryRulesProblem("prediction", [spot({ stop_loss_pct: 3.5 })])).toMatch(/never use a stop-loss/);
    expect(categoryRulesProblem("prediction", [spot({ take_profit_pct: 3 })])).toMatch(/take_profit_pct/);
  });
  it("a crypto spot rule without a stop is refused; with one it passes", () => {
    expect(categoryRulesProblem("crypto_spot", [spot()])).toMatch(/has no stop/);
    expect(categoryRulesProblem("crypto_spot", [spot({ stop_loss_pct: 3.5, trailing_stop_pct: 3.5 })])).toBeNull();
  });
  it("categories no venue offers refuse every save", () => {
    expect(categoryRulesProblem("options", [spot({ stop_loss_pct: 3.5 })])).toMatch(/no connected venue/);
    expect(categoryRulesProblem("futures", [spot({ stop_loss_pct: 3.5 })])).toMatch(/no connected venue/);
  });
  it("menu categories and stored strategies map to their own rule set", () => {
    expect(categoryForGroup("prediction")).toBe("prediction");
    expect(categoryForGroup("crypto")).toBe("crypto_spot");
    expect(categoryForGroup("metals")).toBe("metals");
    expect(categoryOfStrategy("reentry", { category: "prediction" })).toBe("prediction");
    expect(categoryOfStrategy("reentry", {})).toBe("crypto_spot");
  });
});
