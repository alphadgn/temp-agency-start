import { describe, expect, it } from "vitest";
import {
  STRATEGY_SOURCES,
  sourceIdForStrategy,
  strategyRedirectTarget,
  strategySourceById,
  strategyTabLabel,
} from "@/domain/strategy-sources";
import { toLedgerEvent } from "@/domain/ledger-rows";

describe("strategy source registry", () => {
  it("lists every source with its group and venue colour, each with its own page", () => {
    expect(STRATEGY_SOURCES.map((s) => [s.id, s.label, s.venue, s.group])).toEqual([
      ["kraken", "Kraken CLI", "kraken", "crypto"],
      ["robinhood", "Robinhood CLI", "robinhood", "crypto"],
      ["user-data", "User data", null, "crypto"],
      ["short", "Short (paper)", null, "crypto"],
      ["kalshi-perps", "Kalshi Perps", "kalshi", "crypto"],
      ["metals", "Metals", "kalshi", "metals"],
      ["energy", "Energy", "kalshi", "energy"],
      ["indices", "Indices", "kalshi", "indices"],
      ["prediction", "Probability edge", null, "prediction"],
    ]);
    expect(new Set(STRATEGY_SOURCES.map((s) => s.id)).size).toBe(STRATEGY_SOURCES.length);
  });

  it("unknown source ids have no page", () => {
    expect(strategySourceById("coinbase")).toBeNull();
  });

  it("/strategy honours old ?tab= links first", () => {
    expect(strategyRedirectTarget("user", null)).toBe("user-data");
    expect(strategyRedirectTarget("robinhood", { source: "house", kind: "reentry" })).toBe("robinhood");
  });

  it("/strategy opens the armed strategy's page, else Kraken CLI", () => {
    expect(strategyRedirectTarget(undefined, { source: "csv", kind: "reentry" })).toBe("user-data");
    expect(strategyRedirectTarget(undefined, { source: "house", kind: "pullback" })).toBe("kraken");
    expect(strategyRedirectTarget(undefined, null)).toBe("kraken");
    expect(sourceIdForStrategy({ source: "house", kind: "reentry" })).toBe("kraken");
  });

  it("the tab names the source page it is on", () => {
    expect(strategyTabLabel("/strategy/kraken")).toBe("Strategy: Kraken CLI");
    expect(strategyTabLabel("/strategy/user-data")).toBe("Strategy: User data");
    expect(strategyTabLabel("/dashboard")).toBe("Strategy");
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
