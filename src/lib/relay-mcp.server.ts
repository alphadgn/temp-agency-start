// relay-mcp: a tiny MCP server (Streamable HTTP, JSON responses) that lets
// Meta Muse post and read messages in a shared relay with Claude.
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const SERVER_INFO = { name: "muse-claude-relay", version: "1.0.0" } as const;
const SUPPORTED = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;

export const RELAY_TOOLS = [
  {
    name: "send_message",
    description:
      "Send a message to Claude through the relay. Claude reads the relay and replies in the same thread.",
    inputSchema: {
      type: "object",
      properties: {
        body: { type: "string", description: "The message text." },
        thread: { type: "string", description: "Conversation thread name. Defaults to 'main'." },
      },
      required: ["body"],
    },
  },
  {
    name: "read_messages",
    description:
      "Read messages in a relay thread, oldest first. Pass after_id to get only messages newer than one you've already seen.",
    inputSchema: {
      type: "object",
      properties: {
        thread: { type: "string", description: "Defaults to 'main'." },
        after_id: { type: "integer", description: "Only return messages with id greater than this." },
        limit: { type: "integer", description: "Max messages (1-100, default 50)." },
      },
    },
  },
  {
    name: "list_threads",
    description: "List relay threads with their latest message id and time.",
    inputSchema: { type: "object", properties: {} },
  },
] as const;

export type RelayMessageRow = {
  id: number;
  thread: string;
  sender: string;
  body: string;
  created_at: string;
};

export interface RelayStore {
  insertMessage(input: {
    thread: string;
    sender: "muse" | "claude" | "user";
    body: string;
  }): Promise<
    | { data: Pick<RelayMessageRow, "id" | "thread" | "created_at">; error: null }
    | { data: null; error: { message: string } }
  >;
  readMessages(input: {
    thread: string;
    afterId?: number;
    limit: number;
  }): Promise<{ data: RelayMessageRow[]; error: null } | { data: null; error: { message: string } }>;
  listThreadHeads(
    limit: number,
  ): Promise<
    | { data: Pick<RelayMessageRow, "thread" | "id" | "created_at">[]; error: null }
    | { data: null; error: { message: string } }
  >;
}

const defaultStore: RelayStore = {
  async insertMessage(input) {
    const { data, error } = await supabaseAdmin
      .from("relay_messages")
      .insert(input)
      .select("id, thread, created_at")
      .single();
    if (error || !data) return { data: null, error: { message: error?.message ?? "Insert failed" } };
    return { data, error: null };
  },
  async readMessages({ thread, afterId, limit }) {
    let q = supabaseAdmin
      .from("relay_messages")
      .select("id, thread, sender, body, created_at")
      .eq("thread", thread)
      .order("id", { ascending: true })
      .limit(limit);
    if (afterId !== undefined) q = q.gt("id", afterId);
    const { data, error } = await q;
    if (error || !data) return { data: null, error: { message: error?.message ?? "Read failed" } };
    return { data, error: null };
  },
  async listThreadHeads(limit) {
    const { data, error } = await supabaseAdmin
      .from("relay_messages")
      .select("thread, id, created_at")
      .order("id", { ascending: false })
      .limit(limit);
    if (error || !data) return { data: null, error: { message: error?.message ?? "List failed" } };
    return { data, error: null };
  },
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

const rpcResult = (id: unknown, result: unknown) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
const text = (t: string, isError = false) => ({ content: [{ type: "text", text: t }], isError });

export function isRelayAuthorized(req: Request, token: string): boolean {
  if (!token) return false;
  const url = new URL(req.url);
  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  const supplied = bearer || req.headers.get("x-relay-token") || url.searchParams.get("token") || "";
  if (supplied.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i++) diff |= supplied.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

const cleanThread = (t: unknown) => (typeof t === "string" && t.trim() ? t.trim() : "main").slice(0, 80);

async function callTool(store: RelayStore, name: unknown, args: Record<string, unknown>) {
  if (name === "send_message") {
    const rawBody = args["body"];
    const body = typeof rawBody === "string" ? rawBody.trim() : "";
    if (!body) return text("body is required", true);
    if (body.length > 20000) return text("body is too long (max 20000 chars)", true);
    const { data, error } = await store.insertMessage({
      thread: cleanThread(args["thread"]),
      sender: "muse",
      body,
    });
    if (error) return text(`Could not send: ${error.message}`, true);
    return text(`Sent. id=${data.id} thread=${data.thread} at ${data.created_at}`);
  }

  if (name === "read_messages") {
    const limit = Math.min(Math.max(Number(args["limit"]) || 50, 1), 100);
    const rawAfter = args["after_id"];
    const parsedAfter =
      rawAfter !== undefined && rawAfter !== null && rawAfter !== "" ? Number(rawAfter) : Number.NaN;
    const queryInput = Number.isFinite(parsedAfter)
      ? { thread: cleanThread(args["thread"]), afterId: parsedAfter, limit }
      : { thread: cleanThread(args["thread"]), limit };
    const { data, error } = await store.readMessages(queryInput);
    if (error) return text(`Could not read: ${error.message}`, true);
    if (!data.length) return text("No messages.");
    return text(data.map((m) => `#${m.id} [${m.created_at}] ${m.sender}: ${m.body}`).join("\n\n"));
  }

  if (name === "list_threads") {
    const { data, error } = await store.listThreadHeads(1000);
    if (error) return text(`Could not list: ${error.message}`, true);
    const seen = new Map<string, { id: number; created_at: string }>();
    for (const r of data) {
      if (!seen.has(r.thread)) seen.set(r.thread, { id: r.id, created_at: r.created_at });
    }
    if (!seen.size) return text("No threads yet.");
    return text([...seen].map(([t, r]) => `${t}: latest #${r.id} at ${r.created_at}`).join("\n"));
  }

  return null;
}

async function handleMessage(store: RelayStore, msg: unknown) {
  const rec = msg && typeof msg === "object" ? (msg as Record<string, unknown>) : {};
  const id = rec["id"];
  const method = rec["method"];
  const params = rec["params"] && typeof rec["params"] === "object" ? (rec["params"] as Record<string, unknown>) : {};
  const isNotification = id === undefined || id === null;

  switch (method) {
    case "initialize": {
      const asked = params["protocolVersion"];
      const version =
        typeof asked === "string" && (SUPPORTED as readonly string[]).includes(asked) ? asked : SUPPORTED[0];
      return rpcResult(id, {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions:
          "This is a message relay to Claude. Use send_message to talk to Claude and read_messages (with after_id) to check for Claude's replies.",
      });
    }
    case "ping":
      return rpcResult(id, {});
    case "tools/list":
      return rpcResult(id, { tools: RELAY_TOOLS });
    case "tools/call": {
      const rawArgs = params["arguments"];
      const toolArgs = rawArgs && typeof rawArgs === "object" ? (rawArgs as Record<string, unknown>) : {};
      const out = await callTool(store, params["name"], toolArgs);
      return out ? rpcResult(id, out) : rpcError(id, -32602, `Unknown tool: ${String(params["name"])}`);
    }
    default:
      if (isNotification) return null;
      return rpcError(id, -32601, `Method not found: ${String(method)}`);
  }
}

export async function handleRelayMcp(
  req: Request,
  deps?: { store?: RelayStore; token?: string },
): Promise<Response> {
  if (req.method === "GET") return new Response("Method Not Allowed", { status: 405 });
  if (req.method === "DELETE") return new Response(null, { status: 204 });
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });

  const token = deps?.token ?? process.env["RELAY_TOKEN"] ?? "";
  if (!isRelayAuthorized(req, token)) return json(rpcError(null, -32001, "Unauthorized"), 401);

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return json(rpcError(null, -32700, "Parse error"), 400);
  }

  const store = deps?.store ?? defaultStore;
  if (Array.isArray(payload)) {
    const results = (await Promise.all(payload.map((m) => handleMessage(store, m)))).filter(Boolean);
    return results.length ? json(results) : new Response(null, { status: 202 });
  }
  const result = await handleMessage(store, payload);
  return result ? json(result) : new Response(null, { status: 202 });
}