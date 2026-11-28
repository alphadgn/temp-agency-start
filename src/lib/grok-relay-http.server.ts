import { isGrokRelayAuthorized } from "@/lib/grok-relay-auth.server";

/** Streamable HTTP handler for /api/public/grok-relay-mcp. */
export async function handleGrokRelayMcpRequest(request: Request, tokenOverride?: string): Promise<Response> {
  const token = tokenOverride ?? process.env["GROK_RELAY_TOKEN"] ?? "";
  if (!isGrokRelayAuthorized(request, token)) {
    return new Response("Unauthorized", { status: 401, headers: { "cache-control": "no-store" } });
  }
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
  if (request.method === "DELETE") return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  if (request.method !== "POST") return new Response("Method Not Allowed", { status: 405, headers: { allow: "POST" } });
  if (Number(request.headers.get("content-length") ?? 0) > 24000) return new Response("Request too large", { status: 413 });
  const raw = await request.text();
  if (raw.length > 24000) return new Response("Request too large", { status: 413 });
  let payload: unknown;
  try { payload = JSON.parse(raw); } catch { return new Response("Invalid JSON", { status: 400 }); }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return new Response("One JSON-RPC request required", { status: 400 });
  }
  const message = payload as Record<string, unknown>;
  // Mutation notifications have no response or reliable acknowledgement; never let them wake Grok.
  if (message["method"] === "tools/call" && (message["id"] === undefined || message["id"] === null)) {
    return new Response("Tool calls require an id", { status: 400 });
  }
  const [{ createMcpProtocolHandler }, { default: relay }] = await Promise.all([
    import("@lovable.dev/mcp-js/protocols/mcp"),
    import("@/lib/mcp/grok-relay/index"),
  ]);
  const headers = new Headers(request.headers);
  headers.set("accept", "application/json, text/event-stream");
  headers.set("content-type", "application/json");
  const response = await createMcpProtocolHandler(relay)(
    new Request(request.url, { method: "POST", headers, body: raw, signal: request.signal }),
  );
  response.headers.set("cache-control", "no-store");
  return response;
}