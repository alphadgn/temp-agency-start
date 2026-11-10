import { describe, expect, it } from "vitest";
import { evaluateLiveRoute, leverageCeiling, routeFor, LIVE_ROUTE_ACTIVE } from "@/domain/live-route";

const base = { leverage: 2, country: "GB", tradingState: "running" as const };

describe("live route v5", () => {
  it("routes options to Robinhood and futures to Kraken", () => {
    expect(routeFor("wallet", "options")).toBe("handoff_robinhood");
    expect(routeFor("wallet", "futures")).toBe("handoff_kraken");
  });
  it("caps Kraken, Robinhood, wallet spot and margin at 5x", () => {
    for (const r of [{ mode: "kraken" }, { mode: "robinhood" }, { mode: "wallet", chain: "base", type: "spot" }, { mode: "wallet", chain: "base", type: "margin" }] as const)
      expect(evaluateLiveRoute({ ...base, ...r, leverage: 6 }).allowed).toBe(false);
  });
  it("applies no app leverage cap on the handoff route", () => {
    expect(leverageCeiling("handoff_kraken")).toBeNull();
    expect(evaluateLiveRoute({ ...base, mode: "wallet", chain: "ethereum", type: "futures", leverage: 20 }).allowed).toBe(true);
  });
  it("blocks wallet perps for US and territories", () => {
    expect(evaluateLiveRoute({ ...base, mode: "wallet", chain: "base", type: "perpetuals", country: "US" }).allowed).toBe(false);
    expect(evaluateLiveRoute({ ...base, mode: "wallet", chain: "base", type: "perpetuals", country: "PR" }).allowed).toBe(false);
  });
  it("kill switch blocks every route including handoff", () => {
    expect(evaluateLiveRoute({ ...base, mode: "wallet", chain: "base", type: "options", tradingState: "paused" }).allowed).toBe(false);
  });
  it("margin only on Ethereum, Base, Arbitrum", () => {
    expect(evaluateLiveRoute({ ...base, mode: "wallet", chain: "robinhood_chain", type: "margin" }).allowed).toBe(false);
  });
  it("unknown location blocks", () => {
    expect(evaluateLiveRoute({ ...base, mode: "kraken", country: null }).allowed).toBe(false);
  });
  it("live route is not activated", () => expect(LIVE_ROUTE_ACTIVE).toBe(false));
});
