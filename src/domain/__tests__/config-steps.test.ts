import { describe, expect, it } from "vitest";

import {
  CONFIG_ASSET_CLASSES,
  completeStep,
  hashProvider,
  initialFlow,
  offeredProviders,
  openProviderStep,
  pickAsset,
  showActivation,
  showFinal,
  stepVisible,
  toggleStep,
} from "@/domain/config-steps";

describe("Trading Configuration steps", () => {
  it("opens with only the Paper or Live dropdown", () => {
    const flow = initialFlow();
    expect([0, 1, 2, 3, 4, 5].filter((i) => stepVisible(flow, i))).toEqual([0]);
    expect(flow.open).toBe(0);
    expect(showFinal(flow)).toBe(false);
  });

  it("reveals one step per completed step, then activation and save", () => {
    let flow = initialFlow();
    for (let i = 0; i < 6; i++) {
      expect(stepVisible(flow, i + 1)).toBe(false);
      expect(showFinal(flow)).toBe(false);
      flow = completeStep(flow, i);
    }
    expect(showFinal(flow)).toBe(true);
    expect(flow.open).toBeNull();
  });

  it("cannot skip ahead", () => {
    expect(completeStep(initialFlow(), 3)).toEqual(initialFlow());
    expect(toggleStep(initialFlow(), 2)).toEqual(initialFlow());
  });

  it("keeps earlier steps reachable to edit without losing progress", () => {
    const all = { done: 6, open: null };
    expect(toggleStep(all, 0)).toEqual({ done: 6, open: 0 });
    expect(completeStep({ done: 6, open: 0 }, 0)).toEqual({ done: 6, open: null });
  });

  it("offers the six asset classes in order", () => {
    expect(CONFIG_ASSET_CLASSES.map((c) => c.label)).toEqual(["Stocks", "Crypto", "Futures", "Forex", "Bonds", "ETFs"]);
  });

  it("stops at a class with no provider", () => {
    for (const id of ["futures", "forex", "bonds"] as const) {
      expect(offeredProviders(id)).toEqual([]);
      expect(pickAsset({ done: 6, open: 1 }, id, "kraken")).toEqual({ done: 1, open: 1 });
    }
  });

  it("sends the holder back to pick a provider the class offers", () => {
    expect(pickAsset({ done: 6, open: 1 }, "stocks", "kraken")).toEqual({ done: 2, open: 2 });
    expect(pickAsset({ done: 1, open: 1 }, "crypto", "kraken")).toEqual({ done: 2, open: 2 });
    expect(pickAsset({ done: 6, open: 1 }, "crypto", "kraken")).toEqual({ done: 6, open: null });
  });

  it("opens the provider step for old connection links", () => {
    expect(hashProvider("kraken-pairs")).toBe("kraken");
    expect(hashProvider("robinhood")).toBe("robinhood");
    expect(hashProvider("")).toBeNull();
    expect(openProviderStep(initialFlow())).toEqual({ done: 2, open: 2 });
    expect(offeredProviders(null)).toEqual(["robinhood_mcp", "kraken"]);
  });

  it("hides the 12 checks in Paper unless live is still on", () => {
    expect(showActivation("paper", false)).toBe(false);
    expect(showActivation("live", false)).toBe(true);
    expect(showActivation("paper", true)).toBe(true);
  });
});
