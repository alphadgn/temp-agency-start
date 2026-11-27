import { describe, expect, it, vi } from "vitest";
import { mapCapabilities, type AdvertisedTool, type EquitySafetyFacts } from "@/domain/robinhood-mcp";
import { fingerprintsOf } from "@/lib/robinhood-mcp.server";
import { executeRobinhoodMcpEquityOrder, type EquityOrderDeps } from "@/lib/robinhood-mcp-equity.server";

const reviewTool: AdvertisedTool = {
  name: "rh_equity_review_v1",
  description: "Review an equity order before placement",
  inputSchema: {
    type: "object",
    properties: {
      symbol: { type: "string" },
      side: { type: "string" },
      order_type: { type: "string" },
      quantity: { type: "number" },
      limit_price: { type: "number" },
      time_in_force: { type: "string" },
    },
    required: ["symbol", "side", "quantity", "limit_price"],
  },
};
const placeTool: AdvertisedTool = {
  name: "rh_equity_submit_v1",
  description: "Place a reviewed equity order",
  inputSchema: {
    type: "object",
    properties: {
      symbol: { type: "string" },
      side: { type: "string" },
      order_type: { type: "string" },
      quantity: { type: "number" },
      limit_price: { type: "number" },
      review_id: { type: "string" },
      client_order_id: { type: "string" },
    },
    required: ["symbol", "side", "quantity", "limit_price", "review_id"],
  },
};
const tools = [reviewTool, placeTool];
const validMapping = mapCapabilities(tools, fingerprintsOf(tools));

const healthyFacts = (): EquitySafetyFacts => ({
  liveRouteActive: true,
  globalKillSwitch: false,
  liveEnabled: true,
  holderProblem: null,
  country: "US",
  tradingState: "running",
  mcpConnected: true,
  missingOrderCapabilities: [],
});

describe("Robinhood Agentic guarded equity execution (mocked, no real orders)", () => {
  it("blocks in PAPER mode without opening an MCP session", async () => {
    const withOrderSession = vi.fn();
    const recorded: unknown[] = [];
    const deps: EquityOrderDeps = {
      readSafetyFacts: async () => ({ facts: { ...healthyFacts(), liveEnabled: false }, mapping: validMapping }),
      withOrderSession,
      runUnifiedGate: async () => ({ passed: true, code: null, reason: null }),
      recordOrder: async (r) => { recorded.push(r); },
    };
    const res = await executeRobinhoodMcpEquityOrder("holder-1", { symbol: "AAPL", quantity: 1, limitPrice: 190 }, deps);
    expect(res.status).toBe("blocked");
    expect(res.detail).toContain("PAPER");
    expect(withOrderSession).not.toHaveBeenCalled();
    expect(recorded).toHaveLength(1);
  });

  it("runs advertised order_review before order_place and records submitted order", async () => {
    const calls: string[] = [];
    const recorded: Array<{ status: string; venueOrderId: string | null; reviewTool: string | null; placeTool: string | null }> = [];
    const deps: EquityOrderDeps = {
      readSafetyFacts: async () => ({ facts: healthyFacts(), mapping: validMapping }),
      withOrderSession: async (_uid, work) =>
        work({
          listTools: async () => tools,
          callTool: async (name, args) => {
            calls.push(name);
            if (name === reviewTool.name) return { structuredContent: { approved: true, review_id: "rev-42" } };
            expect(args["review_id"]).toBe("rev-42");
            expect(args["symbol"]).toBe("AAPL");
            return { structuredContent: { status: "accepted", order_id: "rh-ord-99" } };
          },
        }),
      runUnifiedGate: async () => ({ passed: true, code: null, reason: null }),
      recordOrder: async (r) => { recorded.push(r); },
    };
    const res = await executeRobinhoodMcpEquityOrder("holder-1", { symbol: "aapl", quantity: 2, limitPrice: 195.25 }, deps);
    expect(calls).toEqual(["rh_equity_review_v1", "rh_equity_submit_v1"]);
    expect(res.status).toBe("submitted");
    expect(res.venueOrderId).toBe("rh-ord-99");
    expect(recorded[0]).toMatchObject({ status: "submitted", venueOrderId: "rh-ord-99", reviewTool: "rh_equity_review_v1", placeTool: "rh_equity_submit_v1" });
  });

  it("surfaces pending human approval from review without calling order_place", async () => {
    const calls: string[] = [];
    const deps: EquityOrderDeps = {
      readSafetyFacts: async () => ({ facts: healthyFacts(), mapping: validMapping }),
      withOrderSession: async (_uid, work) =>
        work({
          listTools: async () => tools,
          callTool: async (name) => {
            calls.push(name);
            return { structuredContent: { status: "pending_human_approval", order_id: "rh-pend-1", approval_url: "https://robinhood.com/agentic/approve/1" } };
          },
        }),
      runUnifiedGate: async () => ({ passed: true, code: null, reason: null }),
      recordOrder: async () => {},
    };
    const res = await executeRobinhoodMcpEquityOrder("holder-1", { symbol: "MSFT", quantity: 1, limitPrice: 400 }, deps);
    expect(calls).toEqual(["rh_equity_review_v1"]);
    expect(res.status).toBe("pending_approval");
    expect(res.approvalUrl).toBe("https://robinhood.com/agentic/approve/1");
  });

  it("surfaces pending human approval from place as pending_approval, not failure", async () => {
    const deps: EquityOrderDeps = {
      readSafetyFacts: async () => ({ facts: healthyFacts(), mapping: validMapping }),
      withOrderSession: async (_uid, work) =>
        work({
          listTools: async () => tools,
          callTool: async (name) =>
            name === reviewTool.name
              ? { structuredContent: { approved: true, review_id: "rev-7" } }
              : { structuredContent: { requires_approval: true, order_id: "rh-pend-2" } },
        }),
      runUnifiedGate: async () => ({ passed: true, code: null, reason: null }),
      recordOrder: async () => {},
    };
    const res = await executeRobinhoodMcpEquityOrder("holder-1", { symbol: "NVDA", quantity: 1, limitPrice: 120 }, deps);
    expect(res.status).toBe("pending_approval");
    expect(res.venueOrderId).toBe("rh-pend-2");
  });

  it("stops placement when the kill switch flips between review and place", async () => {
    let reads = 0;
    const calls: string[] = [];
    const deps: EquityOrderDeps = {
      readSafetyFacts: async () => {
        reads += 1;
        // 1st read: pre-session check; 2nd read: before review; 3rd read: after review, before place.
        return { facts: { ...healthyFacts(), tradingState: reads >= 3 ? "stopped" : "running" }, mapping: validMapping };
      },
      withOrderSession: async (_uid, work) =>
        work({
          listTools: async () => tools,
          callTool: async (name) => {
            calls.push(name);
            return { structuredContent: { approved: true, review_id: "rev-9" } };
          },
        }),
      runUnifiedGate: async () => ({ passed: true, code: null, reason: null }),
      recordOrder: async () => {},
    };
    const res = await executeRobinhoodMcpEquityOrder("holder-1", { symbol: "AAPL", quantity: 1, limitPrice: 200 }, deps);
    expect(calls).toEqual(["rh_equity_review_v1"]);
    expect(res.status).toBe("blocked");
    expect(res.detail).toContain("stopped");
  });

  it("fails closed without calling any tool when order_place schema has drifted", async () => {
    const calls: string[] = [];
    const driftedPlace: AdvertisedTool = { ...placeTool, description: "Changed place tool description" };
    const deps: EquityOrderDeps = {
      readSafetyFacts: async () => ({ facts: healthyFacts(), mapping: validMapping }),
      withOrderSession: async (_uid, work) =>
        work({
          listTools: async () => [reviewTool, driftedPlace],
          callTool: async (name) => { calls.push(name); return {}; },
        }),
      runUnifiedGate: async () => ({ passed: true, code: null, reason: null }),
      recordOrder: async () => {},
    };
    const res = await executeRobinhoodMcpEquityOrder("holder-1", { symbol: "AAPL", quantity: 1, limitPrice: 200 }, deps);
    expect(calls).toEqual([]);
    expect(res.status).toBe("blocked");
    expect(res.detail).toContain("order_place");
  });

  it("blocks before any MCP call when the unified safety gate returns a lockout code", async () => {
    const withOrderSession = vi.fn();
    const deps: EquityOrderDeps = {
      readSafetyFacts: async () => ({ facts: healthyFacts(), mapping: validMapping }),
      withOrderSession,
      runUnifiedGate: async () => ({ passed: false, code: "CONSECUTIVE_LOSS_LOCKOUT", reason: "Consecutive-loss lockout: 3 losing trades." }),
      recordOrder: async () => {},
    };
    const res = await executeRobinhoodMcpEquityOrder("holder-1", { symbol: "AAPL", side: "sell", quantity: 1, limitPrice: 180 }, deps);
    expect(res.status).toBe("blocked");
    expect(res.rejectionCode).toBe("CONSECUTIVE_LOSS_LOCKOUT");
    expect(withOrderSession).not.toHaveBeenCalled();
  });

  it("sends a sell through review and place when the safety gate passes", async () => {
    const seen: unknown[] = [];
    const deps: EquityOrderDeps = {
      readSafetyFacts: async () => ({ facts: healthyFacts(), mapping: validMapping }),
      withOrderSession: async (_uid, work) =>
        work({
          listTools: async () => tools,
          callTool: async (name, args) => {
            seen.push(args["side"]);
            if (name === reviewTool.name) return { structuredContent: { approved: true, review_id: "rev-sell" } };
            return { structuredContent: { status: "accepted", order_id: "rh-sell-1" } };
          },
        }),
      runUnifiedGate: async () => ({ passed: true, code: null, reason: null }),
      recordOrder: async () => {},
    };
    const res = await executeRobinhoodMcpEquityOrder("holder-1", { symbol: "AAPL", side: "sell", quantity: 1, limitPrice: 180 }, deps);
    expect(res.status).toBe("submitted");
    expect(seen).toEqual(["sell", "sell"]);
    expect(res.detail).toContain("SELL");
  });
});