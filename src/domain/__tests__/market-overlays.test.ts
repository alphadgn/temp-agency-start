import { describe, expect, it } from "vitest";
import { marketOverlays, fibonacciZones } from "@/domain/market-overlays";
const bars = (closes: number[]) => closes.map(close => ({ high: close + 1, low: close - 1, close, volume: 10 }));

describe("four-hour overlays", () => {
  it("uses confirmed up-leg anchors and exact Fibonacci ratios", () => {
    const fib = fibonacciZones(bars([100, 98, 90, 98, 105, 115, 120, 115, 110]));
    expect(fib?.direction).toBe("up");
    expect(fib?.start).toBe(89); expect(fib?.end).toBe(121);
    expect(fib?.levels.map(l => l.ratio)).toEqual([0.236, 0.382, 0.5, 0.618, 0.786]);
    expect(fib?.levels.find(l => l.ratio === 0.618)?.price).toBeCloseTo(101.224);
    expect(fib?.extensions.find(l => l.ratio === 1.618)?.price).toBeCloseTo(140.776);
  });
  it("retraces a down leg upward, not below its trough", () => {
    const fib = fibonacciZones(bars([120, 122, 130, 122, 115, 105, 100, 105, 110]));
    expect(fib?.direction).toBe("down");
    expect(fib?.levels.find(l => l.ratio === 0.618)?.price).toBeCloseTo(118.776);
  });
  it("does not use an unconfirmed last-bar swing", () => {
    expect(fibonacciZones(bars([100, 98, 90, 98, 105, 115, 120]))).toBeNull();
  });
  it("returns unknown overlays for insufficient or invalid bars", () => {
    const short = marketOverlays(bars([100, 102]));
    expect(short.bollinger).toBeNull(); expect(short.ichimoku).toBeNull();
    const invalid = marketOverlays([...bars(Array(100).fill(100)), { high: NaN, low: 1, close: 2, volume: 10 }]);
    expect(invalid.bollinger).toBeNull(); expect(invalid.ichimoku).toBeNull(); expect(invalid.fibonacci).toBeNull();
  });
  it("Bollinger uses SMA20 and two population standard deviations", () => {
    const result = marketOverlays(bars(Array.from({ length: 20 }, (_, i) => 100 + i))).bollinger;
    expect(result?.middle).toBe(109.5);
    expect(result?.upper).toBeCloseTo(109.5 + 2 * Math.sqrt(33.25));
    expect(result?.lower).toBeCloseTo(109.5 - 2 * Math.sqrt(33.25));
  });
  it("constant prices have unknown z, not fabricated zero or NaN", () => {
    expect(marketOverlays(bars(Array(20).fill(100))).bollinger?.z).toBeNull();
  });
  it("Ichimoku compares against spans generated 26 bars ago and separates projections", () => {
    const ichi = marketOverlays(bars(Array.from({ length: 100 }, (_, i) => 100 + i))).ichimoku;
    expect(ichi?.tenkan).toBe(195); expect(ichi?.kijun).toBe(186.5);
    expect(ichi?.cloudTop).toBe(164.75); expect(ichi?.cloudBottom).toBe(147.5);
    expect(ichi?.projectedSpanA).toBe(190.75); expect(ichi?.projectedSpanB).toBe(173.5);
    expect(ichi?.position).toBe("above");
  });
  it("requires 78 bars for the current displaced Ichimoku cloud", () => {
    expect(marketOverlays(bars(Array(77).fill(100))).ichimoku).toBeNull();
    expect(marketOverlays(bars(Array(78).fill(100))).ichimoku?.cloudTop).toBe(100);
  });
});