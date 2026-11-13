import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { executionsToFills, parseOrder, robinhoodMessage } from "@/domain/robinhood";
import { applyFill, dedupeFills, sumPartials, type LotBook } from "@/domain/fills";
import { signRobinhood } from "@/lib/robinhood-sign.server";
import { bestBidAsk, buildTransportCall, getAccount, robinhoodPlainTextError } from "@/lib/robinhood-api.server";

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
  it("shows Robinhood's own words for an unknown key, without the query string", () => {
    const m = robinhoodPlainTextError(401, "An API credential matching the passed in api key was not found.", "/api/v1/crypto/trading/accounts/?unused=1");
    expect(m).toContain("Robinhood answered 401 for /api/v1/crypto/trading/accounts/: An API credential matching the passed in api key was not found.");
    expect(m).toContain("rh-api-");
    expect(m).not.toContain("unused=1");
  });
  it("empty body uses statusText, then a short fallback", () => {
    expect(robinhoodPlainTextError(401, "", "/api/v1/crypto/trading/accounts/", "Unauthorized")).toBe(
      "Robinhood answered 401 for /api/v1/crypto/trading/accounts/: Unauthorized",
    );
    expect(robinhoodPlainTextError(500, "   ")).toBe("Robinhood answered 500: no message");
  });
  it("trims the body to 200 characters after redacting secrets", () => {
    const apiKey = "rh-api-6148effc-c0b1-486c-8940-a1d099456be6";
    const blob = "q/nEtxp/P2Or3hph3KejBqnw5o9qeuQ+hYRnB56FaHbjDsNUY9KhB1asMxohDnzdVFSD7StaTqjSd9U9HvaRAw==";
    const m = robinhoodPlainTextError(401, `seen ${apiKey} ${blob} ${"word ".repeat(80)}`, "/api/v1/crypto/trading/accounts/");
    const head = "Robinhood answered 401 for /api/v1/crypto/trading/accounts/: ";
    expect(m.startsWith(`${head}seen [redacted] [redacted] `)).toBe(true);
    expect(m.slice(head.length)).toHaveLength(200);
    expect(m).not.toContain(apiKey);
    expect(m).not.toContain(blob);
  });
  it("strips tags so an HTML error page is one short line", () => {
    expect(robinhoodPlainTextError(401, "<html><body>nope</body></html>", "/p")).toBe("Robinhood answered 401 for /p: nope");
  });
});

const holderKey = {
  apiKey: "rh-api-6148effc-c0b1-486c-8940-a1d099456be6",
  privateKeyB64: Buffer.from(new Uint8Array(32).fill(9)).toString("base64"),
};

describe("Robinhood refusal responses", () => {
  beforeEach(() => {
    vi.stubEnv("ROBINHOOD_AGENT_URL", "");
    vi.stubEnv("ROBINHOOD_MCP_URL", "");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("a plain-text 401 includes the status, the path and Robinhood's words", async () => {
    const seen: Record<string, string>[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      seen.push({ ...(init?.headers as Record<string, string> | undefined) });
      return new Response("An API credential matching the passed in api key was not found.", { status: 401, statusText: "Unauthorized" });
    }));
    const err = await getAccount(holderKey).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    const message = (err as Error).message;
    expect(message).toContain("Robinhood answered 401 for /api/v1/crypto/trading/accounts/: An API credential matching the passed in api key was not found.");
    const sent = seen[0] ?? {};
    expect(sent["x-api-key"]).toBe(holderKey.apiKey);
    expect(sent["x-signature"]).toBeTruthy();
    expect(message).not.toContain(holderKey.apiKey);
    expect(message).not.toContain(holderKey.privateKeyB64);
    expect(message).not.toContain(sent["x-signature"] ?? "");
    expect(message).not.toContain("x-api-key");
    expect(message).not.toContain("x-signature");
  });

  it("drops the query string from a plain-text refusal", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("timestamp is invalid for this request", { status: 401, statusText: "Unauthorized" })));
    const err = await bestBidAsk(holderKey, ["BTC-USD"]).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    const message = (err as Error).message;
    expect(message).toContain("Robinhood answered 401 for /api/v1/crypto/marketdata/best_bid_ask/: timestamp is invalid for this request");
    expect(message).not.toContain("symbol=");
  });

  it("uses statusText when the body is empty", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 401, statusText: "Unauthorized" })));
    await expect(getAccount(holderKey)).rejects.toThrow("Robinhood answered 401 for /api/v1/crypto/trading/accounts/: Unauthorized");
  });

  it("keeps JSON error details and redacts a key echoed in them", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ errors: [{ detail: "insufficient buying power" }] }), { status: 400, statusText: "Bad Request" })));
    await expect(getAccount(holderKey)).rejects.toThrow("Robinhood refused /api/v1/crypto/trading/accounts/: insufficient buying power");

    const echoed = "rh-api-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ errors: [{ detail: `bad key ${echoed} is not active` }, { detail: "also closed" }] }), { status: 403 })));
    const err = await bestBidAsk(holderKey, ["ETH-USD"]).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    const message = (err as Error).message;
    expect(message).toBe("Robinhood refused /api/v1/crypto/marketdata/best_bid_ask/: bad key [redacted] is not active; also closed");
    expect(message).not.toContain(echoed);
    expect(message).not.toContain("symbol=");
  });

  it("redacts secrets in a plain-text body and does not echo the request", async () => {
    const blob = "q/nEtxp/P2Or3hph3KejBqnw5o9qeuQ+hYRnB56FaHbjDsNUY9KhB1asMxohDnzdVFSD7StaTqjSd9U9HvaRAw==";
    const seen: Record<string, string>[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      seen.push({ ...(init?.headers as Record<string, string> | undefined) });
      return new Response(`denied ${holderKey.apiKey} sig ${blob} — credential matching the passed in api key was not found`, { status: 401, statusText: "Unauthorized" });
    }));
    const err = await bestBidAsk(holderKey, ["BTC-USD"]).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    const message = (err as Error).message;
    expect(message).toContain("401");
    expect(message).toContain("/api/v1/crypto/marketdata/best_bid_ask/");
    expect(message).toContain("credential matching the passed in api key was not found");
    expect(message).toContain("[redacted]");
    expect(message).not.toContain(holderKey.apiKey);
    expect(message).not.toContain(blob);
    expect(message).not.toContain(holderKey.privateKeyB64);
    expect(seen[0]?.["x-signature"]).toBeTruthy();
    expect(message).not.toContain(seen[0]?.["x-signature"] ?? "");
    expect(message).not.toContain("x-api-key");
    expect(message).not.toContain("x-signature");
    expect(message).not.toContain("symbol=");
  });

  it("still reads a JSON account", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ account_number: "123456789", status: "active", buying_power: "10.50", buying_power_currency: "USD" }), { status: 200 })));
    await expect(getAccount(holderKey)).resolves.toMatchObject({ accountNumber: "123456789", buyingPowerUsd: 10.5 });
  });
});
