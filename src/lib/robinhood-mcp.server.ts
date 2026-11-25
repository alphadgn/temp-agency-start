import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/cfworker";
import { z } from "zod";
import { ROBINHOOD_MCP_URL, CAPABILITIES, advertisedToolSchema, extractMcpPayload, mapCapabilities, requireCapability, type AdvertisedTool, type CapabilityMap, type McpCapability } from "@/domain/robinhood-mcp";
import { accessToken, loadConnection } from "@/lib/robinhood-mcp-auth.server";

export class CapabilityError extends Error {}

const fingerprint = (tool: AdvertisedTool) => createHash("sha256").update(JSON.stringify({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema, annotations: tool.annotations })).digest("hex");
export const fingerprintsOf = (tools: AdvertisedTool[]) => Object.fromEntries(tools.map((tool) => [tool.name, fingerprint(tool)]));

/** SDK clients are request-local; only durable encrypted tokens are shared between instances. */
export async function withMcpClient<T>(userId: string, work: (client: Client) => Promise<T>, retrySafe = true): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    let unauthorized = false;
    const token = await accessToken(userId, attempt === 1);
    const client = new Client({ name: "temp-agency", version: "1.0.0" }, { jsonSchemaValidator: new CfWorkerJsonSchemaValidator() });
    const transport = new StreamableHTTPClientTransport(new URL(ROBINHOOD_MCP_URL), {
      requestInit: { headers: { Authorization: `Bearer ${token}` }, redirect: "error" },
      fetch: async (input, init) => {
        // Neither SDK redirects nor an unexpected session URL may forward a bearer credential.
        const target = input instanceof Request ? input.url : input.toString();
        if (target !== ROBINHOOD_MCP_URL) throw new Error("Unexpected Robinhood MCP transport URL.");
        const response = await fetch(input, { ...init, redirect: "error", signal: init?.signal ?? AbortSignal.timeout(20000) });
        if (response.status === 401) unauthorized = true;
        return response;
      },
    });
    try {
      await client.connect(transport);
      return await work(client);
    } catch (error) {
      if (unauthorized && attempt === 0 && retrySafe) continue;
      if (error instanceof CapabilityError) throw error;
      throw new Error(unauthorized ? "Robinhood Agentic authorization expired. Reconnect if Verify cannot refresh it." : retrySafe ? "Robinhood Agentic request could not be completed. No order was sent by this connection check." : "Robinhood Agentic order request did not confirm cleanly. Check open orders in Robinhood before retrying.");
    } finally {
      await client.close().catch(() => undefined);
    }
  }
  throw new Error("Robinhood Agentic authorization failed.");
}
export async function listAllTools(client: Client): Promise<AdvertisedTool[]> {
  const tools: AdvertisedTool[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await client.listTools(cursor ? { cursor } : undefined, { timeout: 15000 });
    tools.push(...page.tools.map((tool) => advertisedToolSchema.parse(tool)));
    cursor = page.nextCursor;
    if (tools.length > 300 || (cursor && cursors.has(cursor))) throw new Error("Robinhood tool catalog is incomplete.");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return tools;
}

export function parseStoredCapabilityMap(raw: unknown): CapabilityMap {
  return z.record(z.string(), z.object({ name: z.string(), schema: z.string() })).parse(raw) as CapabilityMap;
}

export function validateToolArgs(tool: AdvertisedTool, args: Record<string, unknown>, capability: McpCapability): void {
  const validator = new CfWorkerJsonSchemaValidator();
  const checked = validator.getValidator(tool.inputSchema)(args);
  if (!checked.valid) {
    throw new CapabilityError(`Robinhood Agentic ${capability} arguments did not match its advertised schema. No order was sent.`);
  }
}

export async function discoverTools(userId: string) {
  const tools = await withMcpClient(userId, listAllTools);
  const mapping = mapCapabilities(tools, fingerprintsOf(tools));
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.from("robinhood_mcp_connections").update({ tools: JSON.parse(JSON.stringify(tools)), capabilities: mapping, updated_at: new Date().toISOString() }).eq("user_id", userId);
  if (error) throw new Error("Could not save Robinhood's advertised tool catalog.");
  return { tools: tools.map((tool) => tool.name), unmatched: CAPABILITIES.filter((capability) => !mapping[capability]) };
}

/** Only non-consequential capabilities are exported to verification/route checks. */
export async function callRobinhoodMcpRead(userId: string, capability: "accounts_balance" | "equity_quote" | "open_positions", args: Record<string, unknown> = {}) {
  const row = await loadConnection(userId);
  if (!row) throw new Error("Robinhood Agentic is not connected.");
  const mapping = parseStoredCapabilityMap(row.capabilities);
  return withMcpClient(userId, async (client) => {
    const tools = await listAllTools(client);
    let tool: AdvertisedTool;
    try { tool = requireCapability(mapping, tools, fingerprintsOf(tools), capability); }
    catch { throw new CapabilityError(`Robinhood Agentic unmatched capability: ${capability}. Verify the connection to inspect its current tools.`); }
    validateToolArgs(tool, args, capability);
    const result = await client.callTool({ name: tool.name, arguments: args }, undefined, { timeout: 20000 });
    if (result.isError) throw new CapabilityError(`Robinhood Agentic ${capability} was refused.`);
    return result;
  });
}

export async function mcpStatus(userId: string) {
  const row = await loadConnection(userId);
  const mapping = row ? parseStoredCapabilityMap(row.capabilities) : {};
  return { connected: !!row, accountLabel: row?.account_label ?? null, expiresAt: row?.expires_at ?? null, verifiedAt: row?.verified_at ?? null, tools: row ? z.array(advertisedToolSchema).parse(row.tools).map((tool) => tool.name) : [], unmatched: CAPABILITIES.filter((capability) => !mapping[capability]) };
}
export async function verifyMcp(userId: string) {
  const catalog = await discoverTools(userId);
  // No arbitrary tool execution from browser inputs. This call must be advertised read-only.
  const result = await callRobinhoodMcpRead(userId, "accounts_balance");
  let accountLabel: string | null = null;
  let buyingPower: number | null = null;
  const payload = extractMcpPayload(result);
  const safeAccount = z.object({ account_label: z.string().max(120).optional(), buying_power: z.union([z.number().finite(), z.string().regex(/^\d+(\.\d+)?$/)]).optional() }).safeParse(payload);
  if (safeAccount.success) {
    accountLabel = safeAccount.data.account_label ?? null;
    const value = safeAccount.data.buying_power;
    buyingPower = value === undefined ? null : Number(value);
  }
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.from("robinhood_mcp_connections").update({ account_label: accountLabel, verified_at: new Date().toISOString() }).eq("user_id", userId);
  if (error) throw new Error("Robinhood answered but verification could not be stored.");
  return { ok: true, detail: `Robinhood Agentic accounts/balance read succeeded. Buying power ${buyingPower === null ? "unknown (not stated in a recognized field)" : `$${buyingPower.toFixed(2)}`}.${catalog.unmatched.length ? ` Unmatched capabilities: ${catalog.unmatched.join(", ")}.` : ""}` };
}

/** Future equity executor preflight: no placement function is exported before supervisor and reconciliation integration. */
export async function requireEquityCapabilities(userId: string, capabilities: McpCapability[] = ["equity_quote", "order_review", "order_place", "order_cancel", "open_positions", "accounts_balance"]) {
  const row = await loadConnection(userId);
  if (!row) throw new Error("Robinhood Agentic is not connected for equities.");
  const mapping = parseStoredCapabilityMap(row.capabilities);
  const tools = await withMcpClient(userId, listAllTools);
  for (const capability of capabilities) requireCapability(mapping, tools, fingerprintsOf(tools), capability);
}