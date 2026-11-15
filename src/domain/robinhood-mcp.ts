import { z } from "zod";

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
  return { status: reviewDisposition(placed) === "pending_approval" ? "pending_approval" : "submitted", result: placed };
}