import { describe, expect, it } from "vitest";
import { employeeTrades, tradeIdentity, type EmployeePosition } from "../employee-trades";
import { applyEmployeePrices, krakenStreamPair } from "../employee-prices";
import { agentCard } from "../agent-card";
import type { OpenPositionView } from "@/lib/positions.functions";

const card = agentCard({ tempId: 25, events: [], desk: null, proposals: [], caps: null, dayStartMs: 0 });
const position = (id: string, venue: string, pair: string, status = "open"): EmployeePosition => ({
  id, proposalId: `proposal-${id}`, tempId: 25, venue, pair, asset: pair.split("/")[0] ?? pair, status, side: "long",
  openedQty: 2, remainingQty: status === "closed" ? 0 : 2, entry: 100, stop: 90, target: 120, realisedUsd: 5,
  protectiveOrder: true, openedAt: "2026-12-20T12:00:00Z", closedAt: null, note: null,
});
const mark = (id: string, venue = "kraken", pair = "ETH/USD"): OpenPositionView => ({
  id, proposalId: `proposal-${id}`, tempId: 25, venue, pair, mode: "live", status: "open", openedQty: 2, remainingQty: 2,
  lotDecimals: 8, entry: 100, stop: 90, target: 120, mark: 110, unrealisedUsd: 19, realisedUsd: 0,
  protectiveOrder: true, lastNote: null, openedAt: null, side: "long", unprotected: false, protectionError: null,
  exitFailures: 0, exitError: null, exitRetryAt: null, trimsDone: 0,
});

describe("employee trade labels and printout", () => {
  it("keeps the exchange and asset on each of several trades", () => {
    const result = employeeTrades(card, [position("k", "kraken", "ETH/USD"), position("r", "robinhood", "ETH/USD"), position("s", "kalshi", "EVENT-YES")], [mark("k"), mark("r", "robinhood")], []);
    expect(result.active.map((t) => [t.venue, t.asset])).toEqual([["kraken", "ETH"], ["robinhood", "ETH"], ["kalshi", "EVENT-YES"]]);
    expect(result.openPnlUsd).toBeNull();
  });
  it("extracts known legacy labels but never invents an exchange", () => {
    expect(tradeIdentity("Buy ETH/USDC spot on Kraken")).toEqual({ asset: "ETH", pair: "ETH/USDC", venue: "kraken" });
    expect(tradeIdentity("ETH/USDC").venue).toBeNull();
    expect(tradeIdentity("Buy ETH/USDC spot on Kraken", "robinhood").venue).toBe("robinhood");
  });
  it("moves a closed position out of active without duplicating its old ledger entry", () => {
    const before = { ...card, active: [{ id: "proposal-k", market: "Buy ETH/USD spot on Kraken", size: 2, pnlUsd: 1 }] };
    const result = employeeTrades(before, [position("k", "kraken", "ETH/USD", "closed")], [], []);
    expect(result.active).toHaveLength(0);
    expect(result.history).toHaveLength(1);
    expect(result.history[0]?.pnlUsd).toBe(5);
  });
  it("shows complete history beyond the abbreviated card limit", () => {
    const result = employeeTrades(card, Array.from({ length: 8 }, (_, i) => position(String(i), "kraken", "ETH/USD", "closed")), [], []);
    expect(result.history).toHaveLength(8);
  });
  it("updates quantity, mark and P&L together in the current printout", () => {
    const p = position("k", "kraken", "ETH/USD");
    p.remainingQty = 1;
    const latest = { ...mark("k"), remainingQty: 1, mark: 125, unrealisedUsd: 24 };
    const result = employeeTrades(card, [p], [latest], []);
    expect(result.active[0]?.size).toBe(1);
    expect(result.active[0]?.live?.mark).toBe(125);
    expect(result.openPnlUsd).toBe(24);
  });
  it("does not mix another TEMP's trades into the selected employee", () => {
    expect(employeeTrades(card, [{ ...position("k", "kraken", "ETH/USD"), tempId: 26 }], [], []).active).toHaveLength(0);
  });
});

describe("live public price overlay", () => {
  it("normalizes Kraken XBT without guessing a malformed pair", () => {
    expect(krakenStreamPair("XBT/USD")).toBe("BTC/USD");
    expect(krakenStreamPair("XXBTZUSD")).toBeNull();
  });
  it("changes Kraken bid and estimated P&L without marking other venues or paper", () => {
    const k = mark("k");
    const r = mark("r", "robinhood");
    const paper = { ...mark("p"), mode: "paper" };
    const result = applyEmployeePrices([k, r, paper], new Map([["ETH/USD", 120]]));
    expect(result[0]?.mark).toBe(120);
    expect(result[0]?.unrealisedUsd).toBeCloseTo(38.08, 8);
    expect(result[1]).toBe(r);
    expect(result[2]).toBe(paper);
  });
  it("keeps unknown entry prices unknown and rejects invalid bids", () => {
    const p = { ...mark("k"), entry: null };
    expect(applyEmployeePrices([p], new Map([["ETH/USD", 120]]))[0]?.unrealisedUsd).toBeNull();
    expect(applyEmployeePrices([p], new Map([["ETH/USD", Number.NaN]]))[0]).toBe(p);
  });
});