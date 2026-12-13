import {
  ROBINHOOD_BASE,
  parseAccount,
  parseBestBidAsk,
  parseHoldings,
  parseOrder,
  parseTradingPairs,
  type RhTradingPair,
  type RhAccount,
  type RhHolding,
  type RhOrder,
  type RhTop,
} from "@/domain/robinhood";
import { robinhoodHeaders } from "@/lib/robinhood-sign.server";

/**
 * Robinhood Crypto Trading API client (v1 endpoints, documented at
 * https://docs.robinhood.com/crypto/trading/). Server only. No function here
 * returns or logs the private key.
 *
 * Transport, chosen per call:
 *  - ROBINHOOD_AGENT_URL (+ ROBINHOOD_AGENT_TOKEN): POST `${url}/v1/request`
 *    with { method, path, body, auth } where auth is the signed header set
 *    (or null when the worker signs with its own key). The worker answers
 *    { status, json }.
 *  - ROBINHOOD_MCP_URL: JSON-RPC `tools/call` of tool `robinhood_request`
 *    with the same arguments; result.structuredContent is { status, json }.
 *  - Neither: a direct signed HTTPS call to trading.robinhood.com.
 */

export interface RobinhoodKey {
  readonly apiKey: string;
  readonly privateKeyB64: string;
}

const TIMEOUT_MS = 12_000;

export interface RhRequest {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly body?: string | undefined;
  readonly auth: Record<string, string> | null;
}

export type RhTransportKind = "agent" | "mcp" | "direct";

export function transportKind(): RhTransportKind {
  if (process.env["ROBINHOOD_AGENT_URL"]) return "agent";
  if (process.env["ROBINHOOD_MCP_URL"]) return "mcp";
  return "direct";
}

/** Exported for tests: what goes over the wire for each transport. */
export function buildTransportCall(
  kind: RhTransportKind,
  req: RhRequest,
  env: { agentUrl?: string | undefined; agentToken?: string | undefined; mcpUrl?: string | undefined },
): { url: string; init: RequestInit } {
  const json = { "Content-Type": "application/json; charset=utf-8" };
  if (kind === "agent") {
    const headers: Record<string, string> = { ...json };
    if (env.agentToken) headers["Authorization"] = `Bearer ${env.agentToken}`;
    return {
      url: `${env.agentUrl!.replace(/\/$/, "")}/v1/request`,
      init: { method: "POST", headers, body: JSON.stringify({ method: req.method, path: req.path, body: req.body ?? null, auth: req.auth }) },
    };
  }
  if (kind === "mcp") {
    const headers: Record<string, string> = { ...json, Accept: "application/json" };
    if (env.agentToken) headers["Authorization"] = `Bearer ${env.agentToken}`;
    return {
      url: env.mcpUrl!,
      init: {
        method: "POST",
        headers,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "robinhood_request", arguments: { method: req.method, path: req.path, body: req.body ?? null, auth: req.auth } },
        }),
      },
    };
  }
  return {
    url: `${ROBINHOOD_BASE}${req.path}`,
    init: { method: req.method, headers: { ...json, ...(req.auth ?? {}) }, ...(req.body ? { body: req.body } : {}) },
  };
}

/** How much of a refusal body is shown on the holder's card. */
const REFUSAL_EXCERPT = 200;

/** Robinhood API keys look like rh-api-<uuid>. Never repeat one in an error. */
const RH_API_KEY = /rh-api-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Private keys and signatures are long base64 (or base64url) blobs. Applied only to response text. */
const LONG_B64 = /[A-Za-z0-9+/_-]{40,}={0,2}/g;

function redactRobinhoodSecrets(text: string): string {
  return text.replace(RH_API_KEY, "[redacted]").replace(LONG_B64, "[redacted]");
}

function responseExcerpt(text: string): string {
  return redactRobinhoodSecrets(text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());
}

/**
 * A Robinhood refusal whose body is not a JSON error object.
 * Status, path (no query) and a short excerpt, or statusText when the body is empty.
 * Exported for tests. Does not include request headers or key material.
 */
export function robinhoodPlainTextError(status: number, text: string, path = "", statusText = ""): string {
  const route = path.split("?")[0];
  const body = responseExcerpt(text);
  const excerpt = (body || responseExcerpt(statusText) || "no message").slice(0, REFUSAL_EXCERPT);
  let hint = "";
  if (/credential matching the passed in api key was not found/i.test(body)) {
    hint = " Check that the API key starts with rh-api-, is copied in full, is Active (not Pending) in Robinhood, and has no IP allowlist.";
  } else if (/timestamp is invalid/i.test(body)) {
    hint = " The request time was rejected; try again in a moment.";
  } else if (/signature/i.test(body)) {
    hint = " The private key does not match the public key saved in Robinhood for this API key.";
  }
  const where = route ? ` for ${route}` : "";
  return `Robinhood answered ${status}${where}: ${excerpt}${hint}`;
}

async function call(key: RobinhoodKey | null, method: "GET" | "POST", path: string, body?: string): Promise<unknown> {
  const kind = transportKind();
  if (kind === "direct" && !key) throw new Error("Robinhood is not connected: no key is stored");
  const auth = key ? robinhoodHeaders({ apiKey: key.apiKey, privateKeyB64: key.privateKeyB64, path, method, body }) : null;
  const { url, init } = buildTransportCall(kind, { method, path, body, auth }, {
    agentUrl: process.env["ROBINHOOD_AGENT_URL"],
    agentToken: process.env["ROBINHOOD_AGENT_TOKEN"],
    mcpUrl: process.env["ROBINHOOD_MCP_URL"],
  });
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      // Robinhood's gateway answers some refusals (bad key, bad timestamp) in plain text.
      throw new Error(robinhoodPlainTextError(res.status, text, path, res.statusText));
    }
  }
  let status = res.status;
  if (kind === "agent") {
    const p = parsed as { status?: number; json?: unknown };
    status = p?.status ?? res.status;
    parsed = p?.json ?? null;
  } else if (kind === "mcp") {
    const p = parsed as { result?: { structuredContent?: { status?: number; json?: unknown } }; error?: { message?: string } };
    if (p?.error) throw new Error(`Robinhood MCP refused: ${p.error.message ?? "error"}`);
    status = p?.result?.structuredContent?.status ?? res.status;
    parsed = p?.result?.structuredContent?.json ?? null;
  }
  if (status < 200 || status >= 300) {
    const record = parsed !== null && typeof parsed === "object" ? (parsed as { errors?: { detail?: string }[] }) : null;
    if (record) {
      const fromJson = record.errors?.map((e) => e.detail).filter(Boolean).join("; ");
      const detail = fromJson ? redactRobinhoodSecrets(fromJson) : `HTTP ${status}`;
      throw new Error(`Robinhood refused ${path.split("?")[0]}: ${detail}`);
    }
    // Empty body, or a transport that forwarded the refusal as a string.
    // statusText is this HTTP response's, so it is used only when the status is too.
    const statusText = status === res.status ? res.statusText : "";
    throw new Error(robinhoodPlainTextError(status, typeof parsed === "string" ? parsed : "", path, statusText));
  }
  return parsed;
}

export async function getAccount(key: RobinhoodKey | null): Promise<RhAccount> {
  const a = parseAccount(await call(key, "GET", "/api/v1/crypto/trading/accounts/"));
  if (!a) throw new Error("Robinhood returned no crypto trading account");
  return a;
}

export async function getHoldings(key: RobinhoodKey | null): Promise<RhHolding[]> {
  return parseHoldings(await call(key, "GET", "/api/v1/crypto/trading/holdings/"));
}

export async function bestBidAsk(key: RobinhoodKey | null, symbols: readonly string[]): Promise<RhTop[]> {
  if (symbols.length === 0) return [];
  const q = symbols.map((s) => `symbol=${encodeURIComponent(s.toUpperCase())}`).join("&");
  return parseBestBidAsk(await call(key, "GET", `/api/v1/crypto/marketdata/best_bid_ask/?${q}`));
}

/** Limit GTC. client_order_id makes a retry idempotent at Robinhood. Side defaults to buy for existing entry callers. */
export async function placeLimitBuy(
  key: RobinhoodKey | null,
  req: { clientOrderId: string; symbol: string; quantity: number; limitPrice: number; side?: "buy" | "sell" },
  beforeSend: () => Promise<void>,
): Promise<RhOrder> {
  const body = JSON.stringify({
    client_order_id: req.clientOrderId,
    side: req.side === "sell" ? "sell" : "buy",
    type: "limit",
    symbol: req.symbol.toUpperCase(),
    limit_order_config: {
      asset_quantity: String(req.quantity),
      limit_price: String(req.limitPrice),
      time_in_force: "gtc",
    },
  });
  // Kill switch: re-read immediately before the request leaves.
  await beforeSend();
  const o = parseOrder(await call(key, "POST", "/api/v1/crypto/trading/orders/", body));
  if (!o) throw new Error("Robinhood accepted the request but returned no order id");
  return o;
}

export async function placeLimitOrder(
  key: RobinhoodKey | null,
  req: { clientOrderId: string; symbol: string; quantity: number; limitPrice: number; side?: "buy" | "sell" },
  beforeSend: () => Promise<void>,
): Promise<RhOrder> {
  return placeLimitBuy(key, req, beforeSend);
}

export async function getOrder(key: RobinhoodKey | null, id: string): Promise<RhOrder | null> {
  return parseOrder(await call(key, "GET", `/api/v1/crypto/trading/orders/${encodeURIComponent(id)}/`));
}

export async function cancelOrder(key: RobinhoodKey | null, id: string): Promise<void> {
  await call(key, "POST", `/api/v1/crypto/trading/orders/${encodeURIComponent(id)}/cancel/`);
}

/** Open orders (Get Crypto Orders, `state=open`), paged by `next`. Read only. */
export async function listOpenOrders(key: RobinhoodKey | null): Promise<import("@/domain/venue-stop").RobinhoodOpenOrder[]> {
  const { parseRobinhoodOrders, robinhoodIsOpen } = await import("@/domain/venue-stop");
  const out: import("@/domain/venue-stop").RobinhoodOpenOrder[] = [];
  // v1 GET /orders/ documents state = open | canceled | partially_filled | filled | failed;
  // a partially filled order still rests, so both open states are listed.
  const seen = new Set<string>();
  for (const state of ["open", "partially_filled"] as const) {
    let path: string | null = `/api/v1/crypto/trading/orders/?state=${state}`;
    for (let page = 0; page < 10 && path; page++) {
      const parsed = parseRobinhoodOrders(await call(key, "GET", path));
      for (const o of parsed.rows.filter(robinhoodIsOpen)) {
        if (seen.has(o.id)) continue;
        seen.add(o.id);
        out.push(o);
      }
      path = parsed.next ? new URL(parsed.next, ROBINHOOD_BASE).pathname + new URL(parsed.next, ROBINHOOD_BASE).search : null;
    }
  }
  return out;
}

/** The pairs Robinhood lists for trading, optionally filtered by symbol. */
export async function getTradingPairs(key: RobinhoodKey | null, symbols: readonly string[] = []): Promise<RhTradingPair[]> {
  const q = symbols.map((s) => `symbol=${encodeURIComponent(s.toUpperCase())}`).join("&");
  return parseTradingPairs(await call(key, "GET", `/api/v1/crypto/trading/trading_pairs/${q ? `?${q}` : ""}`));
}
