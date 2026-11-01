import { describe, expect, it } from "vitest";
import { distinctStrategies } from "../strategies";
import { venueSelectedClass } from "../venue-style";
import type { StoredStrategy } from "../strategy.functions";
import { presetRules } from "@/domain/presets";
import { strategyFingerprint } from "@/domain/strategy-names";

const base = {
  name: "Re-entry strategy", source: "house", mode: "live" as const,
  createdAt: "2026-10-01T00:00:00Z", rawCsv: null, rawText: null,
  rules: presetRules("balanced"),
  kind: "reentry" as const,
  pullback: null,
  short: null,
  hedge: null,
  autoExitAgreedAt: null,
};

describe("strategy picker and venue variants", () => {
  it("keeps the armed copy when identical house rules repeat", () => {
    const row = (id: string, armed: boolean, rules: StoredStrategy["rules"]): StoredStrategy => ({
      ...base, id, armed, rules, label: base.name, fingerprint: strategyFingerprint("reentry", { rules }),
    });
    const copies = [
      row("a", false, base.rules),
      row("b", true, base.rules.map((r) => ({ ...r, notes: "second" }))),
      row("c", false, base.rules.map((r) => ({ ...r, spot_edge_floor_points: 2 }))),
    ];
    const shown = distinctStrategies(copies);
    expect(shown.map((s) => s.id)).toEqual(["b", "c"]);
    expect(shown.map((s) => s.label)).toEqual(["Re-entry strategy (armed)", "Re-entry strategy (copy 2)"]);
  });

  it("uses venue-specific selected states", () => {
    expect(venueSelectedClass("kraken")).toBe("venue-selected-kraken");
    expect(venueSelectedClass("robinhood")).toBe("venue-selected-robinhood");
    expect(venueSelectedClass("both")).toContain("bg-lime");
    expect(venueSelectedClass("polymarket")).toContain("bg-lime");
  });
});
describe("venueTabClass: the Strategy tab follows the selected venue", async () => {
  const { venueTabClass, surfaceVenueOf } = await import("../venue-style");
  it("Kraken purple, Robinhood yellow, Kalshi green", () => {
    expect(venueTabClass("kraken")).toBe("venue-selected-kraken");
    expect(venueTabClass("robinhood")).toBe("venue-selected-robinhood");
    expect(venueTabClass("kalshi")).toBe("venue-selected-kalshi");
  });
  it("User data (no venue) is neutral, never the generic lime", () => {
    expect(venueTabClass(null)).toBe("bg-paper text-ink");
    expect(venueTabClass(null)).not.toContain("lime");
  });
  it("Kalshi containers keep their colour", () => {
    expect(surfaceVenueOf("kalshi")).toBe("kalshi");
    expect(surfaceVenueOf("polymarket")).toBeNull();
  });
});
