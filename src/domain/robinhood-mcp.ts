import { z } from "zod";
import { evaluateLiveRoute, type LiveRouteDecision } from "@/domain/live-route";
import type { TradingState } from "@/domain/kill-switch";

export const ROBINHOOD_MCP_URL = "https://agent.robinhood.com/mcp/trading";
export const ROBINHOOD_CALLBACK_PATH = "/api/robinhood-mcp/callback";
export const CAPABILITIES = ["accounts_balance", "equity_quote", "order_review", "order_place", "order_cancel", "open_positions"] as const;
export type McpCapability = typeof CAPABILITIES[number];
export const advertisedToolSchema = z.object({
  name: z.string().min(1), title: z.string().optional(), description: z.string().optional(),
  inputSchema: z.record(z.string(), z.unknown()),
  annotations: z.object({ readOnlyHint: z.boolean().optional() }).passthrough().optional(),
});
export type AdvertisedTool = z.infer<typeof advertisedToolSchema>;
export type CapabilityMap = Partial<Record<McpCapability, { name: string; schema: string }>>;

export const equitySymbolSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.string().regex(/^[A-Z]{1,5}(\.[A-Z])?$/, "Enter a valid US equity ticker symbol (for example, AAPL)."));

export const equityOrderInputSchema = z.object({
  symbol: equitySymbolSchema,
  side: z.enum(["buy", "sell"]).default("buy"),
  orderType: z.literal("limit").default("limit"),
  quantity: z.number().finite().positive("Quantity must be greater than zero.").max(1_000_000, "Quantity exceeds the safety limit."),
  limitPrice: z.number().finite().positive("Limit price must be greater than zero.").max(1_000_000, "Limit price exceeds the safety limit."),
  timeInForce: z.enum(["gfd", "gtc"]).default("gfd"),
});
export type EquityOrderInput = z.infer<typeof equityOrderInputSchema>;

export const ORDER_ARG_ALIASES: Record<string, readonly string[]> = {
  symbol: ["symbol", "ticker", "instrument_symbol", "equity_symbol"],
  side: ["side", "order_side", "action"],
  orderType: ["order_type", "type"],
  quantity: ["quantity", "qty", "shares", "share_quantity"],
  limitPrice: ["limit_price", "price", "limit"],
  timeInForce: ["time_in_force", "tif"],
  clientOrderId: ["client_order_id", "ref_id", "idempotency_key", "client_id"],
  reviewId: ["review_id", "preview_id", "order_review_id", "confirmation_token", "review_token"],
};
export const QUOTE_ARG_ALIASES: Record<string, readonly string[]> = {
  symbol: ["symbol", "ticker", "instrument_symbol", "equity_symbol"],
};
export const CANCEL_ARG_ALIASES: Record<string, readonly string[]> = {
  orderId: ["order_id", "id", "venue_order_id"],
  symbol: ["symbol", "ticker"],
};

/** Match descriptions, not guessed remote names. Ambiguous or unsafe reads stay unmatched. */
export function mapCapabilities(tools: AdvertisedTool[], fingerprints: Record<string, string>): CapabilityMap {
  const mapping: CapabilityMap = {};
  const patterns: Record<McpCapability, RegExp> = {
    accounts_balance: /(?=.*\b(account|accounts)\b)(?=.*\b(balance|balances|buying power)\b)/,
    equity_quote: /(?=.*\b(equity|equities|stock|stocks)\b)(?=.*\b(quote|quotes|price|prices)\b)/,
    order_review: /(?=.*\b(order|orders|trade)\b)(?=.*\b(review|preview|preflight)\b)/,
    order_place: /(?=.*\b(order|orders|trade)\b)(?=.*\b(place|submit|execute)\b)/,
    order_cancel: /(?=.*\b(order|orders)\b)(?=.*\b(cancel|cancelled|cancellation)\b)/,
    open_positions: /\b(positions|holdings)\b/,
  };
  for (const capability of CAPABILITIES) {
    const readOnly = ["accounts_balance", "equity_quote", "open_positions"].includes(capability);
    const matches = tools.filter((tool) => {
      const text = `${tool.title ?? ""} ${tool.description ?? ""} ${tool.name.replace(/[_-]/g, " ")}`.toLowerCase();
      return patterns[capability].test(text) && (!readOnly || tool.annotations?.readOnlyHint === true) &&
        (!readOnly || !/\b(place|submit|execute|cancel|withdraw|transfer)\b/.test(text));
    });
    const match = matches.length === 1 ? matches[0] : undefined;
    const schema = match ? fingerprints[match.name] : undefined;
    if (match && schema) mapping[capability] = { name: match.name, schema };
  }
  return mapping;
}

export function requireCapability(mapping: CapabilityMap, tools: AdvertisedTool[], fingerprints: Record<string, string>, capability: McpCapability): AdvertisedTool {
  const mapped = mapping[capability];
  const tool = tools.find((t) => t.name === mapped?.name);
  if (!mapped || !tool || fingerprints[tool.name] !== mapped.schema) {
    throw new Error(`Robinhood Agentic unmatched capability: ${capability}. Verify the connection to inspect its current tools.`);
  }
  return tool;
}

const normalizeKey = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/-/g, "_").toLowerCase();

/** Maps canonical order fields only onto parameters advertised by the tool's JSON schema. Never guesses required parameters. */
export function buildToolArgsFromSchema(
  tool: AdvertisedTool,
  canonicalValues: Record<string, unknown>,
  aliases: Record<string, readonly string[]>,
  capability: McpCapability,
): Record<string, unknown> {
  const props = tool.inputSchema["properties"];
  const propMap = props && typeof props === "object" && !Array.isArray(props) ? (props as Record<string, Record<string, unknown>>) : {};
  const required = Array.isArray(tool.inputSchema["required"])
    ? tool.inputSchema["required"].filter((k): k is string => typeof k === "string")
    : [];
  const out: Record<string, unknown> = {};
  for (const [propName, schema] of Object.entries(propMap)) {
    const norm = normalizeKey(propName);
    const matchedFields = Object.entries(aliases).filter(([, names]) => names.includes(norm));
    if (matchedFields.length !== 1) continue;
    const field = matchedFields[0]?.[0];
    const raw = field ? canonicalValues[field] : undefined;
    if (raw === undefined || raw === null || raw === "") continue;
    const expectedType = schema && typeof schema === "object" ? schema["type"] : undefined;
    if (expectedType === "string") {
      out[propName] = String(raw);
    } else if (expectedType === "number" || expectedType === "integer") {
      const num = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(num) || (expectedType === "integer" && !Number.isInteger(num))) {
        throw new Error(`Robinhood Agentic ${capability} parameter ${propName} expects a valid ${expectedType}.`);
      }
      out[propName] = num;
    } else {
      out[propName] = raw;
    }
  }
  const missing = required.filter((k) => !(k in out));
  if (missing.length > 0) {
    throw new Error(`Robinhood Agentic ${capability} requires advertised parameter ${missing.join(", ")} that could not be mapped without guessing. No order was sent.`);
  }
  return out;
}

export function extractMcpPayload(result: unknown): unknown {
  if (!result || typeof result !== "object") return null;
  const rec = result as Record<string, unknown>;
  if (rec["structuredContent"] !== undefined && rec["structuredContent"] !== null) return rec["structuredContent"];
  if (rec["toolResult"] !== undefined && rec["toolResult"] !== null) return rec["toolResult"];
  if (Array.isArray(rec["content"])) {
    const text = rec["content"].find((item) => item && typeof item === "object" && (item as { type?: unknown }).type === "text");
    if (text && "text" in text && typeof (text as { text?: unknown }).text === "string") {
      try { return JSON.parse((text as { text: string }).text); } catch { return null; }
    }
  }
  return null;
}

export function isRobinhoodHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "robinhood.com" || url.hostname.endsWith(".robinhood.com")) && !url.username && !url.password && !url.port;
  } catch {
    return false;
  }
}

export function extractOrderSummary(payload: unknown): {
  orderId: string | null;
  reviewId: string | null;
  status: string | null;
  approvalUrl: string | null;
  message: string | null;
} {
  if (!payload || typeof payload !== "object") return { orderId: null, reviewId: null, status: null, approvalUrl: null, message: null };
  const parsed = z.object({
    order_id: z.string().max(160).optional(),
    id: z.string().max(160).optional(),
    review_id: z.string().max(160).optional(),
    preview_id: z.string().max(160).optional(),
    confirmation_token: z.string().max(256).optional(),
    status: z.string().max(80).optional(),
    approval_url: z.string().max(512).optional(),
    message: z.string().max(240).optional(),
  }).safeParse(payload);
  if (!parsed.success) return { orderId: null, reviewId: null, status: null, approvalUrl: null, message: null };
  const d = parsed.data;
  const approvalUrl = d.approval_url && isRobinhoodHttpsUrl(d.approval_url) ? d.approval_url : null;
  return {
    orderId: d.order_id ?? d.id ?? null,
    reviewId: d.review_id ?? d.preview_id ?? d.confirmation_token ?? null,
    status: d.status ?? null,
    approvalUrl,
    message: d.message ?? null,
  };
}

const positiveNumber = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? v : null;
  if (typeof v === "string" && /^\d+(\.\d+)?$/.test(v.trim())) {
    const n = Number(v.trim());
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
};

export function extractQuoteSummary(symbol: string, payload: unknown): {
  symbol: string;
  price: number | null;
  bid: number | null;
  ask: number | null;
  asOf: string | null;
} {
  if (!payload || typeof payload !== "object") return { symbol, price: null, bid: null, ask: null, asOf: null };
  const rec = payload as Record<string, unknown>;
  const price = positiveNumber(rec["price"] ?? rec["last_trade_price"] ?? rec["last_extended_hours_trade_price"] ?? rec["mark_price"]);
  const bid = positiveNumber(rec["bid_price"] ?? rec["bid"]);
  const ask = positiveNumber(rec["ask_price"] ?? rec["ask"]);
  const asOfRaw = rec["updated_at"] ?? rec["as_of"] ?? rec["timestamp"];
  return { symbol, price, bid, ask, asOf: typeof asOfRaw === "string" ? asOfRaw.slice(0, 64) : null };
}

export interface EquitySafetyFacts {
  liveRouteActive: boolean;
  globalKillSwitch: boolean;
  liveEnabled: boolean;
  holderProblem: string | null;
  country: string | null;
  tradingState: TradingState;
  mcpConnected: boolean;
  missingOrderCapabilities: readonly McpCapability[];
}

/** Pure pre-execution safety gate check for live Robinhood Agentic equity orders. */
export function equitySafetyBlockers(facts: EquitySafetyFacts): { blockers: string[]; route: LiveRouteDecision } {
  const blockers: string[] = [];
  if (!facts.liveRouteActive) blockers.push("Live trading routes are currently disabled.");
  if (facts.globalKillSwitch) blockers.push("Live placement is paused by the operator's global kill switch.");
  if (!facts.liveEnabled) blockers.push("Live trading is off (account is in PAPER mode). Switch to LIVE before submitting an equity order.");
  if (facts.holderProblem) blockers.push(facts.holderProblem);
  const route = evaluateLiveRoute({ mode: "robinhood", type: "spot", leverage: 1, country: facts.country, tradingState: facts.tradingState });
  if (!route.allowed) blockers.push(...route.reasons);
  if (!facts.mcpConnected) blockers.push("Robinhood Agentic (MCP) is not connected.");
  else if (facts.missingOrderCapabilities.length > 0) {
    blockers.push(`Robinhood Agentic unmatched capability: ${facts.missingOrderCapabilities.join(", ")}. Verify the connection to inspect its current tools.`);
  }
  return { blockers, route };
}

/** A route check is never a fill, even when live execution is enabled elsewhere. */
export function checkedRouteResult(allowed: boolean) {
  return { placed: false as const, note: allowed ? "Allowed. Safety gates checked and setup saved; no order was placed." : "Not allowed. Setup saved with the reasons; no order was placed." };
}

/** No inferred approval: unknown output blocks placement. */
export function reviewDisposition(result: unknown): "approved" | "pending_approval" | "blocked" {
  if (!result || typeof result !== "object") return "blocked";
  const parsed = z.object({ status: z.string().optional(), approved: z.boolean().optional(), requires_approval: z.boolean().optional(), pending_approval: z.boolean().optional() }).safeParse(result);
  if (!parsed.success) return "blocked";
  const r = parsed.data;
  if (r.requires_approval || r.pending_approval || ["pending_approval", "pending_human_approval", "awaiting_approval"].includes(r.status ?? "")) return "pending_approval";
  if (["rejected", "blocked", "failed"].includes(r.status ?? "")) return "blocked";
  return r.approved === true || r.status === "approved" ? "approved" : "blocked";
}

/** Future equity execution must supply the existing supervisor's fresh gate before review and again before send. */
export async function reviewedEquityOrder(deps: {
  safetyGate: () => Promise<void>;
  review: () => Promise<unknown>;
  place: (review: unknown) => Promise<unknown>;
}) {
  await deps.safetyGate();
  const review = await deps.review();
  const disposition = reviewDisposition(review);
  if (disposition !== "approved") return { status: disposition, result: review };
  await deps.safetyGate();
  const placed = await deps.place(review);
  const placedStatus = placed && typeof placed === "object" && "status" in placed ? (placed as { status?: unknown }).status : undefined;
  if (typeof placedStatus === "string" && ["rejected", "blocked", "failed"].includes(placedStatus)) {
    return { status: "blocked" as const, result: placed };
  }
  return { status: reviewDisposition(placed) === "pending_approval" ? ("pending_approval" as const) : ("submitted" as const), result: placed };
}