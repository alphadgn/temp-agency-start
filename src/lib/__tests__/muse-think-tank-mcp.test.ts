import { describe, expect, it, vi } from "vitest";

import { handleThinkTankMcp } from "@/lib/muse-think-tank-mcp.server";

const TOKEN = "test-token";

function request(input: {
  method?: string;
  token?: string | null;
  body?: unknown;
  contentType?: string;
  accept?: string;
}): Request {
  const headers = new Headers();
  if (input.contentType !== "") headers.set("content-type", input.contentType ?? "application/json");
  if (input.accept !== "") headers.set("accept", input.accept ?? "application/json, text/event-stream");
  if (input.token) headers.set("authorization", `Bearer ${input.token}`);
  const method = input.method ?? "POST";
  return new Request("https://tempagency.wtf/mcp/think-tank", method === "GET"
    ? { method, headers }
    : { method, headers, body: JSON.stringify(input.body ?? {}) });
}

describe("think tank MCP", () => {
  it("returns 401 for a missing or wrong bearer token", async () => {
    expect((await handleThinkTankMcp(request({ token: null }), { token: TOKEN })).status).toBe(401);
    expect((await handleThinkTankMcp(request({ token: "other-token" }), { token: TOKEN })).status).toBe(401);
    expect((await handleThinkTankMcp(request({ token: TOKEN }), { token: undefined })).status).toBe(401);
  });

  it("rejects requests that are not streamable HTTP JSON-RPC", async () => {
    expect((await handleThinkTankMcp(request({ method: "GET", token: TOKEN, body: undefined }), { token: TOKEN })).status).toBe(405);
    expect((await handleThinkTankMcp(request({ token: TOKEN, contentType: "text/plain", body: { jsonrpc: "2.0", method: "ping", id: 1 } }), { token: TOKEN })).status).toBe(415);
    expect((await handleThinkTankMcp(request({ token: TOKEN, accept: "application/json", body: { jsonrpc: "2.0", method: "ping", id: 1 } }), { token: TOKEN })).status).toBe(406);
    expect((await handleThinkTankMcp(request({ token: TOKEN, body: { hello: "rest" } }), { token: TOKEN })).status).toBe(400);
    const ok = await handleThinkTankMcp(request({ token: TOKEN, body: { jsonrpc: "2.0", id: 1, method: "initialize" } }), { token: TOKEN });
    expect(ok.status).toBe(200);
    const payload = await ok.json() as { result: { serverInfo: { name: string } } };
    expect(payload.result.serverInfo.name).toBe("temp-agency-think-tank");
  });

  it("audits tool calls and refuses the denylist without calling the tool", async () => {
    const audit = vi.fn(async () => undefined);
    const callTool = vi.fn(async () => ({ cycles: [] }));
    const listed = await handleThinkTankMcp(
      request({ token: TOKEN, body: { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_think_tank_cycles", arguments: {} } } }),
      { token: TOKEN, audit, callTool },
    );
    expect(listed.status).toBe(200);
    expect(callTool).toHaveBeenCalledOnce();
    expect(audit).toHaveBeenCalledWith("list_think_tank_cycles", expect.stringContaining("ok"));

    const denied = await handleThinkTankMcp(
      request({ token: TOKEN, body: { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "place_order", arguments: { pair: "BTC" } } } }),
      { token: TOKEN, audit, callTool },
    );
    const body = await denied.json() as { error: { message: string } };
    expect(body.error.message).toContain("not available");
    expect(callTool).toHaveBeenCalledOnce();
    expect(audit).toHaveBeenCalledWith("denied", expect.stringContaining("place_order"));

    const state = await handleThinkTankMcp(
      request({ token: TOKEN, body: { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "setTradingState", arguments: {} } } }),
      { token: TOKEN, audit, callTool },
    );
    expect((await state.json() as { error: { code: number } }).error.code).toBe(-32602);
    expect(callTool).toHaveBeenCalledOnce();
  });
});
