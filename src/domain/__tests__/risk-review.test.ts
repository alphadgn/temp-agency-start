import { describe, expect, it } from "vitest";

import { filterSuggestions, refusalBreakdown, refusalReason, PRODUCT_RULES } from "@/domain/risk-review";

const rule = { asset: "BTC", spot_edge_floor_points: 1.5, edge_floor_points: 6, max_stake_usd: 6, max_open_positions: 3, max_symbol_exposure_usd: null, daily_cap_usd: 150 };
const ctx = { rules: [rule], automatic: true, liveEnabled: true, spot: true };
const s = (setting: string, current: string, suggested: string) => ({ setting, current, suggested, why: "", expectedEffect: "" });

describe("risk review suggestion filter", () => {
  it("drops the spot floor 1.5 -> 6 unit mix-up", () => {
    const out = filterSuggestions([s("spot_edge_floor_points", "1.5", "6")], ctx);
    expect(out.kept).toHaveLength(0);
    expect(out.dropped[0]!.reason).toMatch(/unit/);
  });
  it("drops turning Automatic off when the holder confirmed it in Go live", () => {
    const out = filterSuggestions([s("automatic", "true", "false")], ctx);
    expect(out.kept).toHaveLength(0);
    expect(out.dropped[0]!.reason).toMatch(/Go live/);
  });
  it("drops a value already in place", () => {
    expect(filterSuggestions([s("max_open_positions", "3", "3")], ctx).kept).toHaveLength(0);
    expect(filterSuggestions([s("max_stake_usd", "$5", "$6")], ctx).kept).toHaveLength(0);
  });
  it("drops prediction-market fields on a spot strategy", () => {
    expect(filterSuggestions([s("slippage_points", "0", "2")], ctx).kept).toHaveLength(0);
  });
  it("keeps the holder's own risk choices, labelled holder choice", () => {
    const out = filterSuggestions([s("max_open_positions", "3", "2"), s("max_stake_usd", "6", "5")], ctx);
    expect(out.kept.map((k) => k.label)).toEqual(["holder choice", "holder choice"]);
  });
  it("a per-coin cap the app already applies is dropped or labelled applied by the app", () => {
    expect(filterSuggestions([s("max_symbol_exposure_usd", "null", "6")], ctx).kept).toHaveLength(0);
    expect(filterSuggestions([s("max_symbol_exposure_usd", "null", "3")], ctx).kept[0]!.label).toBe("applied by the app");
  });
});

describe("cap refusal breakdown", () => {
  it("sorts the stored refusal details into reasons per rule", () => {
    expect(refusalReason("max_open_positions blocked: XBT/USDC Kraken rule 1: ...")).toBe("max_open_positions");
    expect(refusalReason("supervisor refused: drawdown_ceiling: worst case 1932bp")).toBe("drawdown_ceiling");
    expect(refusalReason("pair not permitted: SOL/USDC is not on the allowlist")).toBe("pair_not_on_allowlist");
    const b = refusalBreakdown([
      { detail: "max_open_positions blocked: x", ruleIndex: 0 },
      { detail: "max_open_positions blocked: y", ruleIndex: 0 },
      { detail: "supervisor refused: edge_below_floor: z", ruleIndex: 1 },
    ]);
    expect(b[0]).toEqual({ rule: 1, reason: "max_open_positions", count: 2 });
  });
  it("product rules say stops exist", () => {
    expect(PRODUCT_RULES).toMatch(/stop-loss/);
    expect(PRODUCT_RULES).not.toMatch(/no stops/);
  });
});
