import { describe, expect, it } from "vitest";

import {
  DEFAULT_TRADING_TYPE_FILTER,
  parseTradingTypeFilter,
  setupVisible,
  sourceVisible,
} from "@/domain/trading-type";

describe("trading type filter", () => {
  it("shows every house strategy on the default filter, including prediction markets", () => {
    expect(sourceVisible("kraken", "venue", DEFAULT_TRADING_TYPE_FILTER)).toBe(true);
    expect(sourceVisible("kalshi-prediction", "prediction", DEFAULT_TRADING_TYPE_FILTER)).toBe(
      true,
    );
    expect(sourceVisible("user-data-crypto", "builder", DEFAULT_TRADING_TYPE_FILTER)).toBe(true);
  });

  it("keeps scalping on spot and hides perps and the prediction market", () => {
    const filter = { style: "scalping" as const, instruments: ["spot" as const] };
    expect(sourceVisible("the-hedge-point", "hedge", filter)).toBe(true);
    expect(sourceVisible("kalshi-perps-crypto", "perps", filter)).toBe(false);
    expect(sourceVisible("kraken", "venue", filter)).toBe(false);
    expect(sourceVisible("kalshi-prediction", "prediction", filter)).toBe(false);
    expect(sourceVisible("user-data-crypto", "builder", filter)).toBe(true);
  });

  it("futures and options match no house strategy", () => {
    const filter = { style: "all" as const, instruments: ["futures" as const, "options" as const] };
    expect(sourceVisible("kraken", "venue", filter)).toBe(false);
    expect(sourceVisible("kalshi-perps-crypto", "perps", filter)).toBe(false);
  });

  it("tags Think Tank setup names the same way", () => {
    const scalping = { style: "scalping" as const, instruments: ["spot" as const] };
    expect(setupVisible("Hedge Point1", scalping)).toBe(true);
    expect(setupVisible("Re-entry1", scalping)).toBe(false);
    expect(setupVisible("Kalshi1", DEFAULT_TRADING_TYPE_FILTER)).toBe(true);
    expect(setupVisible("Kalshi1", scalping)).toBe(false);
  });

  it("repairs a damaged saved filter instead of inventing a type", () => {
    expect(parseTradingTypeFilter({ style: "moon", instruments: ["spot", "nope"] })).toEqual({
      style: "all",
      instruments: ["spot"],
    });
    expect(parseTradingTypeFilter(null)).toEqual(DEFAULT_TRADING_TYPE_FILTER);
  });
});
