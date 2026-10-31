import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** The +1R exception's live wiring: placed at +1R, ATR fixed at placement, and a failed placement keeps the stop. */
describe("trailing stop from +1R (founder-approved exception)", () => {
  const src = readFileSync("src/lib/positions.server.ts", "utf8");
  it("a failed trailing placement alerts the holder and re-places the stationary stop natively", () => {
    const i = src.indexOf("if (!placed.ok && afterR)");
    expect(i).toBeGreaterThan(-1);
    const block = src.slice(i, i + 1500);
    expect(block).toContain("trailingPct: null");
    expect(block).toContain("alertHolder");
  });
  it("the ATR distance is computed when trailing goes live and stored on the position", () => {
    expect(src).toContain("trail_pct_placed: pct");
    expect(src).toMatch(/atrTrailPct\(p\.pair, params\.rsi_interval_minutes \?\? 60, params\.trail_atr_mult \?\? 3, now\)/);
  });
});
