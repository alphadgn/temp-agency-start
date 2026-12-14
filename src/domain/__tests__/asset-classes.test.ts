import { describe, expect, it } from "vitest";

import { ASSET_CLASSES, assetClassById, assetClassOfCategory, assetClassVenues } from "@/domain/asset-classes";
import { pairAvailable } from "@/domain/strategy-sources";

describe("asset class bar", () => {
  it("lists the six requested classes in order, then Prediction markets", () => {
    expect(ASSET_CLASSES.map((c) => c.label)).toEqual(["Stocks", "Crypto", "Futures", "Forex", "Bonds", "ETFs", "Prediction markets"]);
  });

  it("nothing is selected until a class is picked", () => {
    expect(assetClassById(undefined)).toBeNull();
    expect(assetClassVenues(null)).toEqual([]);
  });

  it("Crypto reveals only venues that have a crypto strategy", () => {
    const venues = assetClassVenues(assetClassById("crypto"));
    expect(venues.map((v) => v.id)).toEqual(["kraken", "robinhood", "kalshi", "user-data"]);
    for (const v of venues) expect(pairAvailable(v.id, "crypto")).toBe(true);
  });

  it("a class with no exchange or strategy reveals no venue and says why", () => {
    for (const id of ["stocks", "futures", "forex", "bonds", "etfs"]) {
      const cls = assetClassById(id);
      expect(assetClassVenues(cls)).toEqual([]);
      expect(cls?.empty).toBeTruthy();
    }
  });

  it("a category page marks its own class as selected", () => {
    expect(assetClassOfCategory("crypto")?.id).toBe("crypto");
    expect(assetClassOfCategory("prediction")?.id).toBe("prediction");
    expect(assetClassOfCategory("metals")).toBeNull();
  });
});
