import { describe, expect, it } from "vitest";
import {
  STRATEGY_SOURCES,
  legacyStrategyPage,
  pageForStrategy,
  pairAvailable,
  scopeBuilderRules,
  strategiesFor,
  strategyMenu,
  strategyPagePaths,
  strategyRedirectTarget,
  strategyTabLabel,
} from "@/domain/strategy-sources";
import { toLedgerEvent } from "@/domain/ledger-rows";

const CATS = ["crypto", "metals", "energy", "indices", "prediction"];

describe("Strategy menu generated from the registry", () => {
  it("first level: the four venues in order, each in its colour", () => {
    expect(strategyMenu().map((v) => [v.id, v.label, v.colour])).toEqual([
      ["kraken", "Kraken CLI", "kraken"],
      ["robinhood", "Robinhood CLI", "robinhood"],
      ["kalshi", "Kalshi CLI", "kalshi"],
      ["user-data", "User data", null],
    ]);
  });

  it("second level: every venue lists the same five categories", () => {
    for (const v of strategyMenu()) {
      expect(v.categories.map((c) => c.id)).toEqual(CATS);
      expect(v.categories.map((c) => c.label)).toEqual(["Crypto", "Metals", "Energy", "Indices", "Prediction markets"]);
    }
  });

  it("marks the categories a venue does not offer", () => {
    const notes = Object.fromEntries(strategyMenu().map((v) => [v.id, v.categories.filter((c) => !c.available).map((c) => `${c.id}: ${c.note}`)]));
    expect(notes).toEqual({
      kraken: ["metals: not on Kraken yet", "energy: not on Kraken yet", "indices: not on Kraken yet", "prediction: not on Kraken yet"],
      robinhood: ["metals: not on Robinhood yet", "energy: not on Robinhood yet", "indices: not on Robinhood yet", "prediction: not on Robinhood yet"],
      kalshi: [],
      "user-data": [],
    });
  });

  it("each page shows only its own strategies", () => {
    expect(strategiesFor("kraken", "crypto").map((s) => s.label)).toEqual(["Re-entry and Perfect Pullback", "Short (paper)", "The Hedge Point", "The Hedge Point — Order Flow Only"]);
    expect(strategiesFor("kraken", "crypto").flatMap((s) => s.kinds)).toEqual(["reentry", "pullback", "short", "hedge_point", "hedge_point"]);
    expect(strategiesFor("robinhood", "crypto").map((s) => s.template)).toEqual(["venue"]);
    expect(strategiesFor("kalshi", "crypto").map((s) => s.template)).toEqual(["perps", "hedge", "hedge"]);
    for (const g of ["metals", "energy", "indices"]) {
      expect(strategiesFor("kalshi", g).map((s) => s.template)).toEqual(["perps"]);
    }
    expect(strategiesFor("kalshi", "prediction").map((s) => s.template)).toEqual(["prediction"]);
    for (const g of CATS) expect(strategiesFor("user-data", g).map((s) => s.template)).toEqual(["builder"]);
    expect(new Set(STRATEGY_SOURCES.map((s) => s.id)).size).toBe(STRATEGY_SOURCES.length);
  });

  it("one page path per venue and category", () => {
    expect(strategyPagePaths()).toHaveLength(20);
    expect(strategyPagePaths()).toContain("/strategy/kalshi/metals");
  });

  it("the tab names the venue and category it is on", () => {
    expect(strategyTabLabel("/strategy/kalshi/metals")).toBe("Strategy: Kalshi CLI · Metals");
    expect(strategyTabLabel("/strategy/kraken/crypto")).toBe("Strategy: Kraken CLI · Crypto");
    expect(strategyTabLabel("/strategy/kraken")).toBe("Strategy");
    expect(strategyTabLabel("/dashboard")).toBe("Strategy");
  });
});

describe("old strategy links redirect to the matching page", () => {
  it.each([
    ["kraken", { venue: "kraken", category: "crypto" }],
    ["robinhood", { venue: "robinhood", category: "crypto" }],
    ["user-data", { venue: "user-data", category: "crypto" }],
    ["short", { venue: "kraken", category: "crypto", hash: "short" }],
    ["kalshi-perps", { venue: "kalshi", category: "crypto" }],
    ["metals", { venue: "kalshi", category: "metals" }],
    ["energy", { venue: "kalshi", category: "energy" }],
    ["indices", { venue: "kalshi", category: "indices" }],
    ["prediction", { venue: "kalshi", category: "prediction" }],
  ])("/strategy/%s", (old, page) => {
    expect(legacyStrategyPage(old)).toEqual(page);
  });

  it("unknown ids have no page", () => {
    expect(legacyStrategyPage("coinbase")).toBeNull();
  });

  it("/strategy honours old ?tab= links first", () => {
    expect(strategyRedirectTarget("user", null)).toEqual({ venue: "user-data", category: "crypto" });
    expect(strategyRedirectTarget("robinhood", { source: "house", kind: "reentry" })).toEqual({ venue: "robinhood", category: "crypto" });
  });

  it("/strategy opens the armed strategy's page, else Kraken CLI · Crypto", () => {
    expect(strategyRedirectTarget(undefined, { source: "csv", kind: "reentry" })).toEqual({ venue: "user-data", category: "crypto" });
    expect(strategyRedirectTarget(undefined, { source: "house", kind: "pullback" })).toEqual({ venue: "kraken", category: "crypto" });
    expect(strategyRedirectTarget(undefined, { source: "house", kind: "short" })).toEqual({ venue: "kraken", category: "crypto", hash: "short" });
    expect(strategyRedirectTarget(undefined, null)).toEqual({ venue: "kraken", category: "crypto" });
    expect(pageForStrategy({ source: "house", kind: "reentry" })).toEqual({ venue: "kraken", category: "crypto" });
  });
});

describe("pages a venue does not offer", () => {
  it("have no strategy, so nothing can be armed there", () => {
    for (const g of ["metals", "energy", "indices", "prediction"]) {
      expect(pairAvailable("kraken", g)).toBe(false);
      expect(strategiesFor("kraken", g)).toEqual([]);
      expect(pairAvailable("robinhood", g)).toBe(false);
    }
  });
});

describe("User data builder scoped to the category", () => {
  const scope = (g: string) => strategiesFor("user-data", g)[0]!.builder!;
  it("crypto keeps kraken, robinhood, paper and a blank venue", () => {
    const rows = [
      { asset: "BTC", venue: "kraken" as const },
      { asset: "ETH", venue: "robinhood" as const },
      { asset: "SOL", venue: "paper" as const },
      { asset: "BTC", venue: null },
    ];
    expect(scopeBuilderRules(rows, scope("crypto"), "Crypto").rules).toHaveLength(4);
  });
  it("prediction markets refuse spot venues with a reason", () => {
    const r = scopeBuilderRules([{ asset: "BTC", venue: "kraken" as const }, { asset: "BTC", venue: null }], scope("prediction"), "Prediction markets");
    expect(r.rules).toHaveLength(1);
    expect(r.refused[0]!.reason).toBe("venue kraken does not trade Prediction markets");
  });
  it("metals refuses crypto rows", () => {
    const r = scopeBuilderRules([{ asset: "BTC", venue: null }], scope("metals"), "Metals");
    expect(r.rules).toHaveLength(0);
    expect(r.refused[0]!.reason).toBe("BTC is not a Metals market");
  });
});

describe("record rows the browser can render", () => {
  it("drops a fill row whose TEMP and type live in columns", () => {
    expect(toLedgerEvent({ venue: "kraken", tradeId: "T1", size: 1, price: 2 })).toBeNull();
  });
  it("drops an unknown type and a missing TEMP id", () => {
    expect(toLedgerEvent({ id: "a", at: 1, tempId: 25, type: "fill" })).toBeNull();
    expect(toLedgerEvent({ id: "a", at: 1, type: "hired" })).toBeNull();
  });
  it("keeps a well-formed event", () => {
    expect(toLedgerEvent({ id: "a", at: 1, tempId: 25, type: "hired", startingRank: "intern", note: "x" })).not.toBeNull();
  });
});
