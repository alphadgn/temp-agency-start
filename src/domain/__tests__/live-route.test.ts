import { describe, expect, it } from "vitest";
import { evaluateLiveRoute, leverageCeiling, routeFor, modesForType, LIVE_ROUTE_ACTIVE, US_CODES } from "@/domain/live-route";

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
    for (const country of US_CODES) {
      const result = evaluateLiveRoute({ ...base, mode: "wallet", chain: "base", type: "perpetuals", country });
      expect(result.allowed).toBe(false);
      expect(result.reasons).toContain("Wallet perpetuals are blocked for US users (US and territories).");
    }
  });
  it("Kraken is the only perps execution venue", () => {
    expect(modesForType("perpetuals")).toEqual(["kraken", "wallet"]);
    expect(routeFor("robinhood", "perpetuals")).toBeNull();
    expect(evaluateLiveRoute({ ...base, mode: "robinhood", type: "perpetuals" }).allowed).toBe(false);
    expect(evaluateLiveRoute({ ...base, mode: "wallet", chain: "base", type: "perpetuals" }).allowed).toBe(false);
  });
  it("Kraken perps accepts 1 through 5x but refuses 6x", () => {
    for (const leverage of [1, 2, 3, 4, 5])
      expect(evaluateLiveRoute({ ...base, mode: "kraken", type: "perpetuals", leverage }).allowed).toBe(true);
    expect(evaluateLiveRoute({ ...base, mode: "kraken", type: "perpetuals", leverage: 6 }).allowed).toBe(false);
  });
  it("kill switch blocks every route including handoff", () => {
    expect(evaluateLiveRoute({ ...base, mode: "wallet", chain: "base", type: "options", tradingState: "paused" }).allowed).toBe(false);
  });
  it("includes Robinhood Chain in wallet margin", () => {
    expect(evaluateLiveRoute({ ...base, mode: "wallet", chain: "robinhood_chain", type: "margin" }).allowed).toBe(true);
    expect(evaluateLiveRoute({ ...base, mode: "wallet", chain: "ethereum", type: "margin" }).allowed).toBe(true);
  });
  it("unknown location blocks", () => {
    expect(evaluateLiveRoute({ ...base, mode: "kraken", country: null }).allowed).toBe(false);
  });
  it("live route is activated by the owner", () => expect(LIVE_ROUTE_ACTIVE).toBe(true));
});
