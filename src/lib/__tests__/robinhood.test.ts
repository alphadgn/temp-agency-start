import { describe, expect, it } from "vitest";

import { executionsToFills, parseOrder, robinhoodMessage } from "@/domain/robinhood";
import { applyFill, dedupeFills, sumPartials, type LotBook } from "@/domain/fills";
import { signRobinhood } from "@/lib/robinhood-sign.server";
import { buildTransportCall, robinhoodPlainTextError } from "@/lib/robinhood-api.server";

describe("Robinhood signing", () => {
  it("reproduces the documented example signature", () => {
    // Values from https://docs.robinhood.com/crypto/trading/ "Example Signature".
    // The documented Python example interpolates the body dict, so the signed body is its str() form.
    const body =
      "{'client_order_id': '131de903-5a9c-4260-abc1-28d562a5dcf0', 'side': 'buy', 'symbol': 'BTC-USD', 'type': 'market', 'market_order_config': {'asset_quantity': '0.1'}}";
    const msg = robinhoodMessage({
      apiKey: "rh-api-6148effc-c0b1-486c-8940-a1d099456be6",
      timestamp: "1698708981",
      path: "/api/v1/crypto/trading/orders/",
      method: "POST",
      body,
    });
    expect(signRobinhood("xQnTJVeQLmw1/Mg2YimEViSpw/SdJcgNXZ5kQkAXNPU=", msg)).toBe(
      "q/nEtxp/P2Or3hph3KejBqnw5o9qeuQ+hYRnB56FaHbjDsNUY9KhB1asMxohDnzdVFSD7StaTqjSd9U9HvaRAw==",
    );
  });
  it("omits the body for GET", () => {
    expect(robinhoodMessage({ apiKey: "k", timestamp: 1, path: "/p/", method: "GET" })).toBe("k1/p/GET");
  });
  it("rejects a key that is not 32 bytes", () => {
    expect(() => signRobinhood("AAAA", "x")).toThrow();
  });
});

const order = parseOrder({
  id: "ord-1",
  symbol: "BTC-USD",
  side: "buy",
  state: "partially_filled",
  filled_asset_quantity: "0.3",
  average_price: "50000",
  fee_charged: "3",
  executions: [
    { effective_price: "50000", quantity: "0.1", timestamp: "2026-10-04T10:00:00Z" },
    { effective_price: "50000", quantity: "0.2", timestamp: "2026-10-04T10:01:00Z" },
  ],
})!;

describe("Robinhood executions to fills", () => {
  it("one fill per execution, fee split by quantity", () => {
    const f = executionsToFills(order);
    expect(f).toHaveLength(2);
    expect(f[0]!.notionalUsd).toBeCloseTo(5000);
    expect(f[0]!.feeUsd).toBeCloseTo(1);
    expect(f[1]!.feeUsd).toBeCloseTo(2);
  });
  it("a duplicate execution read twice has the same id and is dropped", () => {
    const a = executionsToFills(order).map((x) => ({ ...x, venue: "robinhood" }));
    const b = executionsToFills(order).map((x) => ({ ...x, venue: "robinhood" }));
    expect(dedupeFills([...a, ...b])).toHaveLength(2);
  });
  it("partial fills sum to the order's executed quantity", () => {
    const s = sumPartials(executionsToFills(order));
    expect(s.size).toBeCloseTo(0.3);
    expect(s.notionalUsd).toBeCloseTo(15000);
    expect(s.feeUsd).toBeCloseTo(3);
  });
  it("realised P&L after fees on a later sell", () => {
    const book: LotBook = new Map();
    for (const f of executionsToFills(order)) applyFill(book, { ...f, venue: "robinhood" });
    // Cost 15000 + 3 fee. Sell 0.3 at 60000 = 18000, fee 6.
    const r = applyFill(book, { venue: "robinhood", symbol: "BTC-USD", side: "sell", size: 0.3, notionalUsd: 18000, feeUsd: 6 });
    expect(r).toBeCloseTo(18000 - 6 - 15003);
  });
});

describe("Robinhood worker and MCP interface", () => {
  const req = { method: "GET" as const, path: "/api/v1/crypto/trading/accounts/", auth: { "x-api-key": "k" } };
  it("agent: POST /v1/request with bearer token", () => {
    const c = buildTransportCall("agent", req, { agentUrl: "https://w.example/", agentToken: "t" });
    expect(c.url).toBe("https://w.example/v1/request");
    expect((c.init.headers as Record<string, string>)["Authorization"]).toBe("Bearer t");
    expect(JSON.parse(String(c.init.body))).toMatchObject({ method: "GET", path: req.path, auth: req.auth });
  });
  it("mcp: tools/call robinhood_request", () => {
    const c = buildTransportCall("mcp", req, { mcpUrl: "https://m.example/mcp" });
    const b = JSON.parse(String(c.init.body));
    expect(b.method).toBe("tools/call");
    expect(b.params.name).toBe("robinhood_request");
  });
  it("direct: signed headers straight to trading.robinhood.com", () => {
    const c = buildTransportCall("direct", req, {});
    expect(c.url).toBe("https://trading.robinhood.com/api/v1/crypto/trading/accounts/");
    expect((c.init.headers as Record<string, string>)["x-api-key"]).toBe("k");
  });
});

describe("Robinhood plain-text errors", () => {
  it("shows Robinhood's own words for an unknown key", () => {
    const m = robinhoodPlainTextError(401, "An API credential matching the passed in api key was not found.");
    expect(m).toContain("Robinhood answered 401: An API credential matching the passed in api key was not found.");
    expect(m).toContain("rh-api-");
  });
  it("empty body says no message", () => {
    expect(robinhoodPlainTextError(500, "")).toBe("Robinhood answered 500 with no message");
  });
});
