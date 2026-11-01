import { describe, expect, it } from "vitest";
import { chartVenueOf, venueLineStyles } from "@/domain/chart-colours";

describe("chart lines use venue colours", () => {
  it("each venue has its own colour and User data is grey", () => {
    const st = venueLineStyles([
      { id: "k", venue: "kraken" },
      { id: "r", venue: "robinhood" },
      { id: "s", venue: "kalshi" },
      { id: "u", venue: "user" },
    ]);
    expect(st.get("k")!.colour).toBe("var(--venue-kraken)");
    expect(st.get("r")!.colour).toBe("var(--venue-robinhood)");
    expect(st.get("s")!.colour).toBe("var(--venue-kalshi)");
    expect(st.get("u")!.colour).toBe("var(--venue-user)");
  });

  it("strategies on the same venue keep the venue colour and differ by dash", () => {
    const st = venueLineStyles([
      { id: "a", venue: "kraken" },
      { id: "b", venue: "kraken" },
      { id: "c", venue: "kraken" },
    ]);
    const all = ["a", "b", "c"].map((id) => st.get(id)!);
    expect(new Set(all.map((s) => s.colour))).toEqual(new Set(["var(--venue-kraken)"]));
    expect(new Set(all.map((s) => s.dash)).size).toBe(3);
  });

  it("holder-made strategies are User data whatever exchange they trade on", () => {
    expect(chartVenueOf({ venue: "kraken", source: "csv", kind: "reentry" })).toBe("user");
    expect(chartVenueOf({ venue: "robinhood", source: "house", kind: "reentry" })).toBe("robinhood");
    expect(chartVenueOf({ venue: null, source: "house", kind: "perps" })).toBe("kalshi");
  });
});
