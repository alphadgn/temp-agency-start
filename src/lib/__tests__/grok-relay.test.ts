import { describe, expect, it, vi } from "vitest";
import { isGrokRelayAuthorized } from "@/lib/grok-relay-auth.server";
import { sendApprovedGrokMessage, type GrokRelayDeps } from "@/lib/grok-relay-service.server";
import { publishPositiveGrokReport } from "@/lib/grok-report-publisher.server";
import type { GrokRelayRow, GrokRelayStore } from "@/lib/grok-relay-store.server";

function fixture(positive = true) {
  const rows: GrokRelayRow[] = [];
  const store: GrokRelayStore = {
    async insert(input) {
      if (rows.some(row => (input.request_id && row.request_id === input.request_id) || (input.reply_to && row.reply_to === input.reply_to) || (input.kind === "positive_report" && row.kind === input.kind && row.cycle_id === input.cycle_id))) return null;
      const row: GrokRelayRow = { id: rows.length + 1, request_id: null, reply_to: null, cycle_id: null, approval_note: null, created_at: "2026-11-28T18:00:00Z", ...input };
      rows.push(row); return row;
    },
    async request(id) { return rows.find(row => row.request_id === id) ?? null; },
    async reply(id) { return rows.find(row => row.reply_to === id) ?? null; },
    async read(thread, after, limit) { return rows.filter(row => row.thread === thread && row.id > after).slice(0, limit); },
    async recent(thread, limit) { return rows.filter(row => row.thread === thread).slice(-limit); },
    async threads() { return rows.map(row => row.thread); },
    async context() { return { cycle: { id: "cycle", status: "awaiting_muse", stages: { chief_of_staff: { status: "completed" } }, passed_count: positive ? 1 : 0, sent_back_count: 0, stricken_count: 0 }, packets: [], latest_market_conditions: [{ price: 123, created_at: "2026-11-28T16:00:00Z" }] }; },
  };
  const reply = vi.fn(async () => "Guidance received: research only. TheRon keeps all trading decisions.");
  const deps: GrokRelayDeps = { store, reply, ready: () => true };
  return { store, rows, reply, deps };
}
const input = { body: "Review the positive report", thread: "main", request_id: "e250616f-3fcd-4445-8b33-758e434a3380", approved: true as const, approval_note: "TheRon: Send it" };
describe("isolated research relay", () => {
  it("requires its own bearer token and refuses query/header alternatives", () => {
    const req = (url: string, headers: HeadersInit = {}) => new Request(url, { headers });
    expect(isGrokRelayAuthorized(req("https://tempagency.wtf/api/public/grok-relay-mcp", { authorization: "Bearer dedicated-test" }), "dedicated-test")).toBe(true);
    expect(isGrokRelayAuthorized(req("https://tempagency.wtf/api/public/grok-relay-mcp", { authorization: "Bearer claude-test" }), "dedicated-test")).toBe(false);
    expect(isGrokRelayAuthorized(req("https://tempagency.wtf/api/public/grok-relay-mcp?token=dedicated-test", { "x-relay-token": "dedicated-test" }), "dedicated-test")).toBe(false);
    expect(isGrokRelayAuthorized(req("https://tempagency.wtf"), "")).toBe(false);
  });
  it("stores Muse guidance, feeds actual report context and stores the Grok reply once", async () => {
    const { deps, rows, reply } = fixture();
    const first = await sendApprovedGrokMessage(input, deps);
    expect(first.status).toBe("replied");
    expect(rows.map(row => row.sender)).toEqual(["muse", "grok"]);
    expect(rows[1]?.body).toContain("Guidance received");
    expect(reply.mock.calls[0]).toBeDefined();
    const second = await sendApprovedGrokMessage(input, deps);
    expect(second.duplicate).toBe(true);
    expect(reply).toHaveBeenCalledTimes(1);
  });
  it("does not wake Grok without approval", async () => {
    const { deps, reply } = fixture();
    await expect(sendApprovedGrokMessage({ ...input, approved: false } as unknown as typeof input, deps)).rejects.toThrow();
    expect(reply).not.toHaveBeenCalled();
  });
  it("claims concurrent requests before any paid call", async () => {
    const { deps, reply } = fixture();
    await Promise.all([sendApprovedGrokMessage(input, deps), sendApprovedGrokMessage(input, deps)]);
    expect(reply).toHaveBeenCalledTimes(1);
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
});
