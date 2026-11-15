import { describe, expect, it, vi } from "vitest";
import { checkedRouteResult, mapCapabilities, requireCapability, reviewedEquityOrder, type AdvertisedTool } from "@/domain/robinhood-mcp";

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
});