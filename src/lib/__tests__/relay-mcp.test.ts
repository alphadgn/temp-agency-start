import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { handleRelayMcp, type RelayMessageRow, type RelayStore } from "../relay-mcp.server";

function makeStore(initial: RelayMessageRow[] = []): RelayStore {
  const rows = [...initial];
  let nextId = rows.reduce((max, r) => Math.max(max, r.id), 0) + 1;
  return {
    async insertMessage(input) {
      const row: RelayMessageRow = {
        id: nextId++,
        thread: input.thread,
        sender: input.sender,
        body: input.body,
        created_at: "2026-11-28T13:55:00.000Z",
      };
      rows.push(row);
      return { data: { id: row.id, thread: row.thread, created_at: row.created_at }, error: null };
    },
    async readMessages({ thread, afterId, limit }) {
      const filtered = rows
        .filter((r) => r.thread === thread && (afterId === undefined || r.id > afterId))
        .sort((a, b) => a.id - b.id)
        .slice(0, limit);
      return { data: filtered, error: null };
    },
    async listThreadHeads(limit) {
      const heads = [...rows]
        .sort((a, b) => b.id - a.id)
        .slice(0, limit)
        .map(({ thread, id, created_at }) => ({ thread, id, created_at }));
      return { data: heads, error: null };
    },
  };
}

const TOKEN = "relay-secret-test-token";

function post(body: unknown, headers: Record<string, string> = {}, query = "") {
  return new Request(`https://tempagency.wtf/api/public/relay-mcp${query}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("relay-mcp", () => {
  it("enforces HTTP methods and fails closed without a valid token", async () => {
    const store = makeStore();
    const getRes = await handleRelayMcp(new Request("https://tempagency.wtf/api/public/relay-mcp", { method: "GET" }), {
      store,
      token: TOKEN,
    });
    expect(getRes.status).toBe(405);

    const delRes = await handleRelayMcp(
      new Request("https://tempagency.wtf/api/public/relay-mcp", { method: "DELETE" }),
      { store, token: TOKEN },
    );
    expect(delRes.status).toBe(204);

    const noTokenRes = await handleRelayMcp(
      post({ jsonrpc: "2.0", id: 1, method: "ping" }),
      { store, token: TOKEN },
    );
    // Empty configured token fails closed
    const failClosed = await handleRelayMcp(
      post({ jsonrpc: "2.0", id: 1, method: "ping" }, { authorization: `Bearer ${TOKEN}` }),
      { store, token: "" },
    );
    expect(failClosed.status).toBe(401);
    expect(noTokenRes.status).toBe(401);

    const wrongToken = await handleRelayMcp(
      post({ jsonrpc: "2.0", id: 1, method: "ping" }, { "x-relay-token": "wrong" }),
      { store, token: TOKEN },
    );
    expect(wrongToken.status).toBe(401);
  });

  it("accepts Bearer, x-relay-token, and ?token= auth and negotiates initialize/tools", async () => {
    const store = makeStore();
    const initRes = await handleRelayMcp(
      post(
        { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
        { authorization: `Bearer ${TOKEN}` },
      ),
      { store, token: TOKEN },
    );
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as { result: { protocolVersion: string; serverInfo: { name: string } } };
    expect(initJson.result.protocolVersion).toBe("2025-03-26");
    expect(initJson.result.serverInfo.name).toBe("muse-claude-relay");

    const listRes = await handleRelayMcp(
      post({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { "x-relay-token": TOKEN }),
      { store, token: TOKEN },
    );
    const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listJson.result.tools.map((t) => t.name)).toEqual(["send_message", "read_messages", "list_threads"]);

    const pingQuery = await handleRelayMcp(
      post({ jsonrpc: "2.0", id: 3, method: "ping" }, {}, `?token=${TOKEN}`),
      { store, token: TOKEN },
    );
    expect(pingQuery.status).toBe(200);
  });

  it("sends, reads with after_id, lists threads, and handles notifications and validation", async () => {
    const store = makeStore([
      { id: 1, thread: "main", sender: "claude", body: "Ready.", created_at: "2026-11-28T13:50:00.000Z" },
    ]);
    const auth = { authorization: `Bearer ${TOKEN}` };

    const sendRes = await handleRelayMcp(
      post(
        { jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "send_message", arguments: { body: "Hello Claude" } } },
        auth,
      ),
      { store, token: TOKEN },
    );
    const sendJson = (await sendRes.json()) as { result: { content: Array<{ text: string }>; isError: boolean } };
    expect(sendJson.result.isError).toBe(false);
    expect(sendJson.result.content[0]?.text).toContain("Sent. id=2 thread=main");

    const readAfter = await handleRelayMcp(
      post(
        {
          jsonrpc: "2.0",
          id: 11,
          method: "tools/call",
          params: { name: "read_messages", arguments: { thread: "main", after_id: 1 } },
        },
        auth,
      ),
      { store, token: TOKEN },
    );
    const readJson = (await readAfter.json()) as { result: { content: Array<{ text: string }> } };
    expect(readJson.result.content[0]?.text).toBe("#2 [2026-11-28T13:55:00.000Z] muse: Hello Claude");

    const threadsRes = await handleRelayMcp(
      post({ jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: "list_threads", arguments: {} } }, auth),
      { store, token: TOKEN },
    );
    const threadsJson = (await threadsRes.json()) as { result: { content: Array<{ text: string }> } };
    expect(threadsJson.result.content[0]?.text).toBe("main: latest #2 at 2026-11-28T13:55:00.000Z");

    const notifRes = await handleRelayMcp(
      post({ jsonrpc: "2.0", method: "notifications/initialized" }, auth),
      { store, token: TOKEN },
    );
    expect(notifRes.status).toBe(202);

    const emptyBody = await handleRelayMcp(
      post(
        { jsonrpc: "2.0", id: 13, method: "tools/call", params: { name: "send_message", arguments: { body: "   " } } },
        auth,
      ),
      { store, token: TOKEN },
    );
    const emptyJson = (await emptyBody.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
    expect(emptyJson.result.isError).toBe(true);
    expect(emptyJson.result.content[0]?.text).toBe("body is required");
  });

  it("does not poll the relay from the one-minute reconcile route", () => {
    const reconcile = readFileSync(new URL("../../routes/api/public/cron/reconcile-orders.ts", import.meta.url), "utf8");
    const scheduled = readFileSync(new URL("../../routes/api/public/cron/chief-of-staff-relay.ts", import.meta.url), "utf8");
    expect(reconcile).not.toContain("pollChiefOfStaffRelay");
    expect(reconcile).not.toContain("handleRelayMcp");
    expect(reconcile).not.toContain("grok-relay");
    expect(reconcile).not.toContain("relay-mcp");
    expect(reconcile).not.toContain("chief-of-staff-relay");
    expect(scheduled).toContain("pollChiefOfStaffRelay");
    expect(scheduled).toContain("48,50 6,7 * * *");
    expect(scheduled).not.toContain("00:00, 06:00, 12:00, 18:00 UTC");
  });
});