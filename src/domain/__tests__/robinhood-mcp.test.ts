import { describe, expect, it, vi } from "vitest";
import {
  ORDER_ARG_ALIASES,
  buildToolArgsFromSchema,
  checkedRouteResult,
  equityOrderInputSchema,
  equitySafetyBlockers,
  extractOrderSummary,
  extractQuoteSummary,
  mapCapabilities,
  requireCapability,
  reviewedEquityOrder,
  type AdvertisedTool,
} from "@/domain/robinhood-mcp";

const tool = (name: string, description: string, readOnly = true): AdvertisedTool => ({ name, description, inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: readOnly } });
describe("Robinhood Agentic capability policy", () => {
  it("uses advertised names instead of a guessed account tool", () => {
    const tools = [tool("rh_actual_123", "Read accounts and buying power balances")];
    expect(mapCapabilities(tools, { rh_actual_123: "hash" }).accounts_balance?.name).toBe("rh_actual_123");
  });
  it("never executes an unmarked accounts tool as read-only verification", () => {
    expect(mapCapabilities([tool("unsafe", "Read accounts and balances", false)], { unsafe: "hash" }).accounts_balance).toBeUndefined();
  });
  it("does not choose between ambiguous advertised account capabilities", () => {
    expect(mapCapabilities([tool("one", "Read account balance"), tool("two", "Read account balance")], { one: "a", two: "b" }).accounts_balance).toBeUndefined();
  });
  it("names the missing equity capability when the catalog changes", () => {
    expect(() => requireCapability({ equity_quote: { name: "old", schema: "v1" } }, [tool("new", "Read equity quote")], { new: "v2" }, "equity_quote")).toThrow("unmatched capability: equity_quote");
  });
  it("blocks changed tool schemas", () => {
    expect(() => requireCapability({ order_review: { name: "review", schema: "v1" } }, [tool("review", "Review orders")], { review: "v2" }, "order_review")).toThrow("order_review");
  });
  it("route checks always report placed=false", () => {
    expect(checkedRouteResult(true).placed).toBe(false);
    expect(checkedRouteResult(false).placed).toBe(false);
  });
});
describe("review before equity placement", () => {
  it("runs the safety gate, remote review, fresh gate, then place in that order", async () => {
    const calls: string[] = [];
    await reviewedEquityOrder({ safetyGate: async () => { calls.push("gate"); }, review: async () => { calls.push("review"); return { approved: true }; }, place: async () => { calls.push("place"); return { status: "accepted" }; } });
    expect(calls).toEqual(["gate", "review", "gate", "place"]);
  });
  it("surfaces pending human approval without placing", async () => {
    const place = vi.fn();
    const r = await reviewedEquityOrder({ safetyGate: async () => {}, review: async () => ({ status: "pending_human_approval" }), place });
    expect(r.status).toBe("pending_approval");
    expect(place).not.toHaveBeenCalled();
  });
  it("fails closed on an unknown review format", async () => {
    const place = vi.fn();
    expect((await reviewedEquityOrder({ safetyGate: async () => {}, review: async () => ({ message: "looks good" }), place })).status).toBe("blocked");
    expect(place).not.toHaveBeenCalled();
  });
  it("a kill switch landing after review prevents placement", async () => {
    const place = vi.fn();
    const gate = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("paused"));
    await expect(reviewedEquityOrder({ safetyGate: gate, review: async () => ({ approved: true }), place })).rejects.toThrow("paused");
    expect(place).not.toHaveBeenCalled();
  });
  it("pending approval from the place response is not called a failure", async () => {
    const r = await reviewedEquityOrder({ safetyGate: async () => {}, review: async () => ({ approved: true }), place: async () => ({ requires_approval: true }) });
    expect(r.status).toBe("pending_approval");
  });
  it("explicitly rejected place response becomes blocked", async () => {
    const r = await reviewedEquityOrder({ safetyGate: async () => {}, review: async () => ({ approved: true }), place: async () => ({ status: "rejected" }) });
    expect(r.status).toBe("blocked");
  });
});
describe("equity order validation, schema mapping and safety blockers", () => {
  it("accepts buy and sell limit equity orders and rejects invalid or negative inputs", () => {
    expect(equityOrderInputSchema.parse({ symbol: " aapl ", quantity: 2, limitPrice: 185.5 })).toMatchObject({ symbol: "AAPL", side: "buy", orderType: "limit", quantity: 2, limitPrice: 185.5, timeInForce: "gfd" });
    expect(equityOrderInputSchema.parse({ symbol: "AAPL", side: "sell", quantity: 1, limitPrice: 180 }).side).toBe("sell");
    expect(() => equityOrderInputSchema.parse({ symbol: "AAPL", side: "short", quantity: 1, limitPrice: 180 })).toThrow();
    expect(() => equityOrderInputSchema.parse({ symbol: "AAPL", quantity: -1, limitPrice: 180 })).toThrow();
    expect(() => equityOrderInputSchema.parse({ symbol: "AAPL", quantity: 1, limitPrice: 0 })).toThrow();
    expect(() => equityOrderInputSchema.parse({ symbol: "BAD$TICKER", quantity: 1, limitPrice: 10 })).toThrow();
  });
  it("maps canonical order fields onto advertised schema properties and fails closed on unknown required fields", () => {
    const advertised: AdvertisedTool = {
      name: "rh_review_v2",
      description: "Review equity order",
      inputSchema: {
        type: "object",
        properties: { ticker: { type: "string" }, share_quantity: { type: "string" }, limit_price: { type: "number" }, order_side: { type: "string" } },
        required: ["ticker", "share_quantity", "limit_price"],
      },
    };
    expect(buildToolArgsFromSchema(advertised, { symbol: "MSFT", quantity: 3, limitPrice: 410.25, side: "buy" }, ORDER_ARG_ALIASES, "order_review")).toEqual({
      ticker: "MSFT",
      share_quantity: "3",
      limit_price: 410.25,
      order_side: "buy",
    });
    const needsAccount: AdvertisedTool = {
      name: "rh_review_acct",
      inputSchema: { type: "object", properties: { symbol: { type: "string" }, account_number: { type: "string" } }, required: ["symbol", "account_number"] },
    };
    expect(() => buildToolArgsFromSchema(needsAccount, { symbol: "MSFT" }, ORDER_ARG_ALIASES, "order_review")).toThrow("account_number");
  });
  it("extracts quotes without fabricating zero and strips untrusted approval URLs", () => {
    expect(extractQuoteSummary("AAPL", { last_trade_price: "212.40", bid_price: "212.35", ask_price: "212.45" })).toMatchObject({ symbol: "AAPL", price: 212.4, bid: 212.35, ask: 212.45 });
    expect(extractQuoteSummary("AAPL", { price: "0" }).price).toBeNull();
    expect(extractQuoteSummary("AAPL", null).price).toBeNull();
    expect(extractOrderSummary({ order_id: "ord-1", approval_url: "https://robinhood.com/approve/1" }).approvalUrl).toBe("https://robinhood.com/approve/1");
    expect(extractOrderSummary({ order_id: "ord-1", approval_url: "https://evil.example/approve/1" }).approvalUrl).toBeNull();
  });
  it("blocks live equity orders when in paper mode, kill switch active, or capabilities missing", () => {
    const base = { liveRouteActive: true, globalKillSwitch: false, liveEnabled: true, holderProblem: null, country: "US", tradingState: "running" as const, mcpConnected: true, missingOrderCapabilities: [] as const };
    expect(equitySafetyBlockers(base).blockers).toEqual([]);
    expect(equitySafetyBlockers({ ...base, liveEnabled: false }).blockers.join(" ")).toContain("PAPER");
    expect(equitySafetyBlockers({ ...base, globalKillSwitch: true }).blockers.join(" ")).toContain("global kill switch");
    expect(equitySafetyBlockers({ ...base, tradingState: "paused" }).blockers.join(" ")).toContain("Kill switch");
    expect(equitySafetyBlockers({ ...base, missingOrderCapabilities: ["order_place"] }).blockers.join(" ")).toContain("order_place");
  });
});