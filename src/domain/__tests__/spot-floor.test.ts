import { describe, expect, it } from "vitest";
import { spotFloorFor } from "@/domain/desk";
import { effectiveEdgeFloor } from "@/domain/strategy";

const rule = { edge_floor_points: 6, spot_edge_floor_points: 1.5 };

describe("spot edge floor", () => {
  it("uses spot_edge_floor_points, not the 6pt prediction-market floor, on an uncalibrated book", () => {
    const f = spotFloorFor(rule, 6);
    expect(f.points).toBe(1.5);
    expect(f.bound).toBe("strategy");
    // The old behaviour: max(1.5, 6) = 6. That refused every spot trade.
    expect(effectiveEdgeFloor(1.5, 6).points).toBe(6);
  });
  it("a losing book raises the spot floor by the same ratio", () => {
    const f = spotFloorFor(rule, 9);
    expect(f.points).toBe(2.3);
    expect(f.bound).toBe("calibrated");
  });
  it("a winning book never lowers the strategy's spot floor", () => {
    expect(spotFloorFor(rule, 4).points).toBe(1.5);
  });
  it("falls back to a quarter of edge_floor_points when no spot floor is set", () => {
    expect(spotFloorFor({ edge_floor_points: 6, spot_edge_floor_points: null }, 6).points).toBe(1.5);
  });
});
