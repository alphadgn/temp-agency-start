import { describe, expect, it } from "vitest";
import { distinctStrategies } from "../strategies";
import { venueSelectedClass } from "../venue-style";
import type { StoredStrategy } from "../strategy.functions";

const base = {
  name: "Value entry: wider net", source: "house", mode: "live" as const,
  createdAt: "2026-10-01T00:00:00Z", rawCsv: null, rawText: null,
  rules: [{ asset: "BTC", spot_edge_floor_points: 1.5, notes: "first" }],
};

describe("strategy picker and venue variants", () => {
  it("keeps the armed copy when identical house rules repeat", () => {
    const copies = [
      { ...base, id: "a", armed: false },
      { ...base, id: "b", armed: true, rules: [{ ...base.rules[0], notes: "second" }] },
      { ...base, id: "c", armed: false, rules: [{ ...base.rules[0], spot_edge_floor_points: 2 }] },
    ] as StoredStrategy[];
    expect(distinctStrategies(copies).map((s) => s.id)).toEqual(["b", "c"]);
  });

  it("uses venue-specific selected states", () => {
    expect(venueSelectedClass("kraken")).toBe("venue-selected-kraken");
    expect(venueSelectedClass("robinhood")).toBe("venue-selected-robinhood");
    expect(venueSelectedClass("both")).toContain("bg-lime");
    expect(venueSelectedClass("polymarket")).toContain("bg-lime");
  });
});