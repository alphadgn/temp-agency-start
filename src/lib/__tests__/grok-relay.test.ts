import { describe, expect, it, vi } from "vitest";
import { isGrokRelayAuthorized } from "@/lib/grok-relay-auth.server";
import { postChiefOfStaffReply, sendApprovedGrokMessage, type GrokRelayDeps } from "@/lib/grok-relay-service.server";
import { pollChiefOfStaffRelay, type ChiefOfStaffPollDeps } from "@/lib/chief-of-staff-relay-poll.server";
import { GROK_REPLY_CONTEXT_CHAR_LIMIT, GROK_REPLY_MAX_TOKENS, GROK_REPLY_TIMEOUT_MS, grokReplyUserContent } from "@/lib/grok-reply.server";
import { publishPositiveGrokReport } from "@/lib/grok-report-publisher.server";
import type { GrokRelayRow, GrokRelayStore } from "@/lib/grok-relay-store.server";

function fixture(positive = true) {
  const rows: GrokRelayRow[] = [];
  const claims = new Set<number>();
  const store: GrokRelayStore = {
    async insert(input) {
      if (rows.some(row => (input.request_id && row.request_id === input.request_id) || (input.reply_to && row.reply_to === input.reply_to) || (input.kind === "positive_report" && row.kind === input.kind && row.cycle_id === input.cycle_id))) return null;
      const row: GrokRelayRow = { id: rows.length + 1, request_id: null, reply_to: null, cycle_id: null, approval_note: null, created_at: "2026-11-28T18:00:00Z", ...input };
      rows.push(row); return row;
    },
    async byId(id) { return rows.find(row => row.id === id) ?? null; },
    async request(id) { return rows.find(row => row.request_id === id) ?? null; },
    async reply(id) { return rows.find(row => row.reply_to === id) ?? null; },
    async claim(id) {
      if (claims.has(id) || rows.some(row => row.reply_to === id)) return false;
      claims.add(id);
      return true;
    },
    async existingReplyTargets(ids) { return new Set(rows.filter(row => row.reply_to !== null && ids.includes(row.reply_to)).map(row => row.reply_to as number)); },
    async read(thread, after, limit) { return rows.filter(row => row.thread === thread && row.id > after).slice(0, limit); },
    async recent(thread, limit) { return rows.filter(row => row.thread === thread).slice(-limit); },
    async threads() { return rows.map(row => row.thread); },
    async context() { return { cycle: { id: "cycle", status: "awaiting_muse", stages: { chief_of_staff: { status: "completed" } }, passed_count: positive ? 1 : 0, sent_back_count: 0, stricken_count: 0 }, packets: [], latest_market_conditions: [{ price: 123, created_at: "2026-11-28T16:00:00Z" }] }; },
  };
  const reply = vi.fn(async () => "Guidance received: research only. TheRon keeps all trading decisions.");
  const wake = vi.fn(async () => {});
  const deps: GrokRelayDeps = { store, reply, ready: () => true, wake };
  return { store, rows, reply, wake, deps };
}
const input = { body: "Review the positive report", thread: "main", request_id: "e250616f-3fcd-4445-8b33-758e434a3380", approved: true as const, approval_note: "TheRon: Send it" };
describe("isolated research relay", () => {
  it("allows 120 seconds for background xAI research with a bounded low-latency response", () => {
    expect(GROK_REPLY_TIMEOUT_MS).toBe(120000);
    expect(GROK_REPLY_MAX_TOKENS).toBe(1000);
  });
  it("bounds supporting evidence as valid JSON without truncating the approved directive", () => {
    const guidance = "TheRon approved this exact research directive.";
    const content = grokReplyUserContent({
      body: guidance,
      history: Array.from({ length: 12 }, (_, id) => ({ sender: "muse", body: `history ${id} ${"h".repeat(7000)}` })),
      context: {
        packets: Array.from({ length: 20 }, (_, id) => ({ id, detail: "p".repeat(10000) })),
        report_market_conditions: [],
        latest_market_conditions: [],
      },
    });
    expect(content.length).toBeLessThanOrEqual(GROK_REPLY_CONTEXT_CHAR_LIMIT);
    const parsed = JSON.parse(content) as { guidance: string; think_tank: { packets: unknown[]; context_window: string } };
    expect(parsed.guidance).toBe(guidance);
    expect(parsed.think_tank.packets.length).toBeLessThan(20);
    expect(parsed.think_tank.context_window).toContain("Omitted rows remain available");
  });
  it("requires its own bearer token and refuses query/header alternatives", () => {
    const req = (url: string, headers: HeadersInit = {}) => new Request(url, { headers });
    expect(isGrokRelayAuthorized(req("https://tempagency.wtf/api/public/grok-relay-mcp", { authorization: "Bearer dedicated-test" }), "dedicated-test")).toBe(true);
    expect(isGrokRelayAuthorized(req("https://tempagency.wtf/api/public/grok-relay-mcp", { authorization: "Bearer claude-test" }), "dedicated-test")).toBe(false);
    expect(isGrokRelayAuthorized(req("https://tempagency.wtf/api/public/grok-relay-mcp?token=dedicated-test", { "x-relay-token": "dedicated-test" }), "dedicated-test")).toBe(false);
    expect(isGrokRelayAuthorized(req("https://tempagency.wtf"), "")).toBe(false);
  });
  it("queues immediate guidance and wakes the Chief without waiting for xAI", async () => {
    const { deps, rows, reply, wake } = fixture();
    const first = await sendApprovedGrokMessage({ ...input, delivery: "immediate" }, deps);
    expect(first.status).toBe("queued");
    expect(first.background).toBe(true);
    expect(rows.map(row => row.sender)).toEqual(["muse"]);
    expect(wake).toHaveBeenCalledWith("main");
    expect(reply).not.toHaveBeenCalled();
    const second = await sendApprovedGrokMessage(input, deps);
    expect(second.duplicate).toBe(true);
    expect(wake).toHaveBeenCalledTimes(1);
    expect(reply).not.toHaveBeenCalled();
  });
  it("does not wake Grok without approval", async () => {
    const { deps, reply } = fixture();
    await expect(sendApprovedGrokMessage({ ...input, approved: false } as unknown as typeof input, deps)).rejects.toThrow();
    expect(reply).not.toHaveBeenCalled();
  });
  it("claims concurrent requests before any paid call", async () => {
    const { deps, reply, wake } = fixture();
    await Promise.all([sendApprovedGrokMessage(input, deps), sendApprovedGrokMessage(input, deps)]);
    expect(wake).toHaveBeenCalledTimes(1);
    expect(reply).not.toHaveBeenCalled();
  });
  it("publishes once per positive report and never wakes Grok", async () => {
    const { store, rows, reply } = fixture();
    expect(await publishPositiveGrokReport("cycle", { store, url: "" })).toEqual({ sent: false, published: true });
    expect(await publishPositiveGrokReport("cycle", { store, url: "" })).toEqual({ sent: false, published: false });
    expect(rows[0]?.kind).toBe("positive_report");
    expect(reply).not.toHaveBeenCalled();
  });
  it("keeps negative reports quiet", async () => {
    const { store, rows } = fixture(false);
    const fetcher = vi.fn();
    expect(await publishPositiveGrokReport("cycle", { store, fetch: fetcher })).toEqual({ sent: false, published: false });
    expect(rows).toHaveLength(0); expect(fetcher).not.toHaveBeenCalled();
  });
  it("reading messages and context cannot wake Grok", async () => {
    const { store, reply } = fixture();
    await store.read("main", 0, 50); await store.context(); await store.threads();
    expect(reply).not.toHaveBeenCalled();
  });
  it("sends a signed positive notification without calling xAI", async () => {
    const { store, reply } = fixture();
    const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
    expect(await publishPositiveGrokReport("cycle", { store, url: "https://muse.example/report", token: "test-not-a-secret", fetch: fetcher })).toEqual({ sent: true, published: true });
    expect(fetcher).toHaveBeenCalledTimes(1); expect(reply).not.toHaveBeenCalled();
  });
  it("polls /api/public/grok-relay-mcp via read_messages and replies via send_message only for unanswered Muse guidance", async () => {
    const { store, rows, reply, deps } = fixture();
    const queued = await sendApprovedGrokMessage({ ...input, delivery: "scheduled" }, deps);
    expect(queued.status).toBe("queued");
    expect(reply).not.toHaveBeenCalled();

    let cursorValue = 0;
    const toolCalls: string[] = [];
    const dispatch = vi.fn(async (request: Request) => {
      expect(new URL(request.url).pathname).toBe("/api/public/grok-relay-mcp");
      expect(request.headers.get("authorization")).toBe("Bearer poll-secret");
      const rpc = await request.json() as { id: number; params: { name: string; arguments: Record<string, unknown> } };
      toolCalls.push(rpc.params.name);
      let result: unknown;
      if (rpc.params.name === "read_messages") {
        result = await store.read(String(rpc.params.arguments["thread"] ?? "main"), Number(rpc.params.arguments["after_id"] ?? 0), Number(rpc.params.arguments["limit"] ?? 50));
      } else if (rpc.params.name === "get_think_tank_context") {
        result = await store.context();
      } else if (rpc.params.name === "send_message") {
        result = await postChiefOfStaffReply({
          sender: "chief_of_staff",
          thread: String(rpc.params.arguments["thread"] ?? "main"),
          reply_to: Number(rpc.params.arguments["reply_to"]),
          kind: (rpc.params.arguments["kind"] as "reply" | "failure") ?? "reply",
          body: String(rpc.params.arguments["body"] ?? ""),
        }, { store });
      }
      return Response.json({ jsonrpc: "2.0", id: rpc.id, result: { content: [{ type: "text", text: JSON.stringify(result) }] } });
    });
    const pollDeps: ChiefOfStaffPollDeps = {
      token: () => "poll-secret",
      ready: () => true,
      dispatch,
      store,
      cursor: { async get() { return cursorValue; }, async set(_t, id) { cursorValue = id; } },
      reply,
    };

    const first = await pollChiefOfStaffRelay({ thread: "main", origin: "https://tempagency.wtf" }, pollDeps);
    expect(first).toEqual({ thread: "main", read: 1, unanswered: 1, replied: 1, failed: 0, cursor: 1 });
    expect(toolCalls).toEqual(["read_messages", "get_think_tank_context", "send_message"]);
    expect(reply).toHaveBeenCalledTimes(1);
    expect(rows.map((r) => [r.sender, r.kind, r.reply_to])).toEqual([["muse", "message", null], ["chief_of_staff", "reply", 1]]);

    // Second poll sees only the Chief of Staff's own reply and does not call xAI again.
    const second = await pollChiefOfStaffRelay({ thread: "main", origin: "https://tempagency.wtf" }, pollDeps);
    expect(second).toEqual({ thread: "main", read: 1, unanswered: 0, replied: 0, failed: 0, cursor: 2 });
    expect(reply).toHaveBeenCalledTimes(1);
  });
  it("does not call xAI or post a failure while another worker holds the request lease", async () => {
    const { store, reply, deps } = fixture();
    const queued = await sendApprovedGrokMessage(input, deps);
    expect(await store.claim(queued.request.id)).toBe(true);
    const dispatch = vi.fn(async (request: Request) => {
      const rpc = await request.json() as { id: number; params: { name: string; arguments: Record<string, unknown> } };
      if (rpc.params.name === "send_message") throw new Error("A leased request must not be answered by a second worker.");
      const result = rpc.params.name === "read_messages"
        ? await store.read("main", 0, 50)
        : await store.context();
      return Response.json({ jsonrpc: "2.0", id: rpc.id, result: { content: [{ type: "text", text: JSON.stringify(result) }] } });
    });
    const pollDeps: ChiefOfStaffPollDeps = {
      token: () => "poll-secret",
      ready: () => true,
      dispatch,
      store,
      cursor: { async get() { return 0; }, async set() { throw new Error("An active lease must hold the cursor."); } },
      reply,
    };
    const result = await pollChiefOfStaffRelay({ thread: "main" }, pollDeps);
    expect(result).toMatchObject({ unanswered: 1, replied: 0, failed: 0, cursor: 0 });
    expect(reply).not.toHaveBeenCalled();
  });
});
