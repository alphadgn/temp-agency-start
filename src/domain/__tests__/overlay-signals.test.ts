import { describe, expect, it } from "vitest";
import { overlaySignal } from "@/domain/market-signals";
import { activeFilters, signalChecks, signalSpec } from "@/domain/signals";
const candles = (closes: number[]) => closes.map((c, i) => ({ t: i * 3_600_000, o: c, h: c + 1, l: c - 1, c, v: 10 }));
describe("optional overlay strategy filters", () => {
  it("Fibonacci and Ichimoku stay off on existing strategies", () => {
    expect(activeFilters({})).toEqual([]);
    expect(signalSpec("fibonacci_distance_pct")?.defaultValue).toBe(1);
    expect(signalSpec("ichimoku_cloud_position")?.defaultValue).toBe(1);
  });
  it("computes absolute nearest Fibonacci distance as a percentage of price", () => {
    const value = overlaySignal("fibonacci_distance_pct", candles([100, 98, 90, 98, 105, 115, 120, 115, 110]));
    expect(value).toBeCloseTo(Math.abs(110 - (121 - 32 * 0.382)) / 110 * 100);
  });
  it("Ichimoku above current cloud is 1 and inside is 0", () => {
    expect(overlaySignal("ichimoku_cloud_position", candles(Array.from({ length: 100 }, (_, i) => 100 + i)))).toBe(1);
    expect(overlaySignal("ichimoku_cloud_position", candles(Array(100).fill(100)))).toBe(0);
  });
  it.each(["fibonacci_distance_pct", "ichimoku_cloud_position"])("missing %s blocks an enabled entry filter", id => {
    expect(signalChecks({ [id]: { op: "gte", value: 1 } }, {})[0]?.pass).toBe(false);
    expect(overlaySignal(id as "fibonacci_distance_pct" | "ichimoku_cloud_position", [])).toBeNull();
  });
});