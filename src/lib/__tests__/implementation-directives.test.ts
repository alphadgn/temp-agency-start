import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  applyDirectiveTransition,
  DIRECTIVE_NOTIFY_INTERVAL_MS,
  directiveNeedsEscalation,
  directiveNotifyDue,
  type DirectiveStatus,
  type ImplementationDirective,
} from "@/domain/implementation-directives";
import { backfillUnnotifiedDirectives } from "@/lib/directive-webhook.server";
import { getDirective, listPendingDirectives, updateDirectiveStatus, type DirectiveToolDeps } from "@/lib/mcp/tools/directives";
import { memoryDirectiveOutbox } from "./directive-memory";

const requestId = "55555555-5555-4555-8555-555555555555";

function row(status: DirectiveStatus, overrides: Partial<ImplementationDirective> = {}): ImplementationDirective {
  return {
    id: 1,
    request_id: requestId,
    source_message_id: 1,
    thread: "main",
    title: "Docs-only title",
    body: "Docs-only title\nLeave trading alone.",
    status,
    commit_sha: status === "implemented" || status === "verified" ? "abc" : null,
    last_error: null,
    attempts: 0,
    created_at: "2026-11-29T00:00:00.000Z",
    updated_at: "2026-11-29T00:00:00.000Z",
    picked_up_at: null,
    implemented_at: status === "implemented" || status === "verified" ? "2026-11-29T01:00:00.000Z" : null,
    verified_at: status === "verified" ? "2026-11-29T02:00:00.000Z" : null,
    ...overrides,
  };
}

const holder = { getUserId: () => "holder-1", getToken: () => "signed-token" };
const anon = { getUserId: () => undefined, getToken: () => undefined };

describe("implementation directive outbox", () => {
  it("rejects every transition that is not in the table", () => {
    const now = "2026-11-29T03:00:00.000Z";
    const rejected: [DirectiveStatus, DirectiveStatus][] = [
      ["pending", "implemented"],
      ["pending", "verified"],
      ["pending", "pending"],
      ["picked_up", "pending"],
      ["picked_up", "verified"],
      ["implemented", "pending"],
      ["implemented", "picked_up"],
      ["verified", "pending"],
      ["verified", "picked_up"],
      ["verified", "implemented"],
      ["failed", "picked_up"],
      ["failed", "implemented"],
      ["failed", "verified"],
    ];
    for (const [from, to] of rejected) {
      expect(() => applyDirectiveTransition(row(from), { status: to, commit_sha: "abc" }, now)).toThrow("Invalid directive transition");
    }
    expect(() => applyDirectiveTransition(row("picked_up"), { status: "implemented" }, now)).toThrow("implemented requires commit_sha");
    const failed = applyDirectiveTransition(row("pending"), { status: "failed", note: "missing fixture" }, now);
    expect(failed.last_error).toBe("missing fixture");
    expect(failed.attempts).toBe(0);
    const retried = applyDirectiveTransition(failed, { status: "pending" }, "2026-11-29T04:00:00.000Z");
    expect(retried.status).toBe("pending");
    expect(retried.attempts).toBe(1);
    expect(retried.updated_at).toBe("2026-11-29T04:00:00.000Z");
  });

  it("escalates pending after 12h, implemented-unverified after 24h, and attempts >= 2", () => {
    const now = Date.parse("2026-11-29T18:00:00.000Z");
    const pending = row("pending", { updated_at: "2026-11-29T06:00:00.000Z" });
    expect(directiveNeedsEscalation(pending, now)).toBe(false);
    expect(directiveNeedsEscalation({ ...pending, updated_at: new Date(now - 12 * 60 * 60 * 1000).toISOString() }, now)).toBe(false);
    expect(directiveNeedsEscalation({ ...pending, updated_at: new Date(now - 12 * 60 * 60 * 1000 - 1).toISOString() }, now)).toBe(true);
    const implemented = row("implemented", { implemented_at: "2026-11-28T18:00:00.000Z", updated_at: "2026-11-28T18:00:00.000Z", verified_at: null });
    expect(directiveNeedsEscalation(implemented, now)).toBe(false);
    expect(directiveNeedsEscalation({ ...implemented, implemented_at: "2026-11-28T17:59:59.000Z" }, now)).toBe(true);
    expect(directiveNeedsEscalation(row("pending", { attempts: 2, updated_at: new Date(now).toISOString() }), now)).toBe(true);
    expect(directiveNeedsEscalation(row("verified", { attempts: 1 }), now)).toBe(false);
    expect(directiveNeedsEscalation(row("verified", { attempts: 2 }), now)).toBe(true);
    expect(directiveNeedsEscalation(row("picked_up", { attempts: 0, updated_at: "2026-11-28T00:00:00.000Z" }), now)).toBe(false);
  });

  it("lists only pending and failed, oldest first, with a capped page and a total", async () => {
    const directives = memoryDirectiveOutbox();
    const specs = [
      ["a", "failed", "2026-11-29T01:00:00.000Z"],
      ["b", "pending", "2026-11-29T02:00:00.000Z"],
      ["c", "implemented", "2026-11-29T00:30:00.000Z"],
      ["d", "pending", "2026-11-29T03:00:00.000Z"],
    ] as const;
    for (const [id, status, at] of specs) {
      const inserted = await directives.insert({ request_id: id, source_message_id: 1, thread: "main", title: id, body: id, created_at: at });
      if (status !== "pending") directives.rows[directives.rows.length - 1] = { ...inserted, status };
    }
    const deps: DirectiveToolDeps = { store: directives, now: () => new Date("2026-11-29T04:00:00.000Z"), writerRole: async () => "admin" };
    const page = JSON.parse((await listPendingDirectives({ limit: 1 }, holder, deps)).content[0]?.text ?? "") as { total: number; directives: { request_id: string; status: string }[] };
    expect(page.total).toBe(3);
    expect(page.directives).toEqual([{ request_id: "a", title: "a", body: "a", status: "failed", created_at: "2026-11-29T01:00:00.000Z", attempts: 0 }]);
    const full = JSON.parse((await listPendingDirectives({}, holder, deps)).content[0]?.text ?? "") as { directives: { request_id: string }[] };
    expect(full.directives.map((item) => item.request_id)).toEqual(["a", "b", "d"]);
  });

  it("rejects unauthenticated reads and writes, and a holder who is not admin or super_admin", async () => {
    const directives = memoryDirectiveOutbox();
    await directives.insert({ request_id: requestId, source_message_id: 1, thread: "main", title: "T", body: "T" });
    const deps: DirectiveToolDeps = { store: directives, now: () => new Date(), writerRole: async () => "admin" };
    await expect(listPendingDirectives({}, anon, deps)).rejects.toThrow("Sign-in required");
    await expect(getDirective({ request_id: requestId }, anon, deps)).rejects.toThrow("Sign-in required");
    await expect(updateDirectiveStatus({ request_id: requestId, status: "picked_up" }, anon, deps)).rejects.toThrow("Sign-in required");
    expect(directives.rows[0]?.status).toBe("pending");
    for (const role of [null, "support"] as const) {
      const blocked: DirectiveToolDeps = { ...deps, writerRole: async () => role };
      await expect(updateDirectiveStatus({ request_id: requestId, status: "picked_up" }, holder, blocked)).rejects.toThrow("Not found");
    }
    expect(directives.rows[0]?.status).toBe("pending");
    const picked = JSON.parse((await updateDirectiveStatus({ request_id: requestId, status: "picked_up" }, holder, { ...deps, writerRole: async () => "super_admin" })).content[0]?.text ?? "") as { status: string };
    expect(picked.status).toBe("picked_up");
  });

  it("writes only implementation_directives from the status tool", async () => {
    const directives = memoryDirectiveOutbox();
    await directives.insert({ request_id: requestId, source_message_id: 1, thread: "main", title: "T", body: "T" });
    const writes = [...directives.writes];
    const foreign = {
      ...directives,
      async insert() { throw new Error("status tool inserted a row"); },
      async listPending() { throw new Error("status tool listed during a write"); },
      async transition(input: { request_id: string; status: DirectiveStatus; commit_sha?: string; note?: string }, now: Date) {
        return directives.transition(input, now);
      },
    };
    const deps: DirectiveToolDeps = { store: foreign, now: () => new Date("2026-11-29T05:00:00.000Z"), writerRole: async () => "admin" };
    await updateDirectiveStatus({ request_id: requestId, status: "picked_up" }, holder, deps);
    expect(directives.writes.slice(writes.length)).toEqual(["implementation_directives"]);
    expect(directives.rows[0]?.status).toBe("picked_up");
    const server = readFileSync(new URL("../implementation-directives.server.ts", import.meta.url), "utf8");
    const tool = readFileSync(new URL("../mcp/tools/directives.ts", import.meta.url), "utf8");
    const tables = [...server.matchAll(/\.from\("([^"]+)"\)/g)].map((match) => match[1]);
    expect(new Set(tables)).toEqual(new Set(["implementation_directives"]));
    expect(server).not.toContain("grok_relay_messages");
    expect(tool).not.toContain(".from(");
    expect(server.match(/transition_implementation_directive/g)?.length).toBeGreaterThan(0);
    const relay = readFileSync(new URL("../mcp/grok-relay/index.ts", import.meta.url), "utf8");
    const relaySend = readFileSync(new URL("../mcp/grok-relay/tools/send-message.ts", import.meta.url), "utf8");
    expect(relay).not.toContain("update_directive_status");
    expect(relay).not.toContain("updateDirectiveStatus");
    expect(relaySend).not.toContain("update_directive_status");
    expect(relaySend).toContain("This tool cannot update directive status.");
  });

  it("keeps the migration additive, service-role only, and off the relay log", () => {
    const sql = readFileSync(new URL("../../../drizzle/migrations/0058_implementation_directives.sql", import.meta.url), "utf8");
    const journal = readFileSync(new URL("../../../drizzle/migrations/meta/_journal.json", import.meta.url), "utf8");
    expect(sql).toContain("CREATE TABLE public.implementation_directives");
    expect(sql).toContain("request_id text NOT NULL UNIQUE");
    expect(sql).toContain("CHECK (status IN ('pending', 'picked_up', 'implemented', 'verified', 'failed'))");
    expect(sql).toContain("implementation_directives_server_only");
    expect(sql).toContain("USING (false)");
    expect(sql).toContain("WITH CHECK (false)");
    expect(sql).toContain("GRANT SELECT, INSERT ON public.implementation_directives TO service_role");
    expect(sql).toContain("REVOKE ALL ON public.implementation_directives FROM PUBLIC, anon, authenticated");
    expect(sql).toContain("CREATE FUNCTION public.transition_implementation_directive");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.transition_implementation_directive(text, text, text, text) TO service_role");
    expect(sql).not.toMatch(/GRANT\s+(UPDATE|DELETE|TRUNCATE)/i);
    expect(sql).not.toMatch(/DROP TABLE/i);
    expect(sql).toContain("ALTER TABLE public.implementation_directives ENABLE ROW LEVEL SECURITY");
    expect(sql).not.toContain("grok_relay_messages");
    expect(journal).toContain("0058_implementation_directives");
  });
});

describe("directive notify backfill", () => {
  const pending = row("pending");

  it("posts a pending row once, then waits an hour after a failed attempt", async () => {
    const now = Date.parse("2026-11-30T00:00:00.000Z");
    expect(directiveNotifyDue(pending, now)).toBe(true);
    expect(directiveNotifyDue({ ...pending, last_notified_at: "2026-11-29T00:00:00.000Z" }, now)).toBe(false);
    expect(directiveNotifyDue({ ...pending, status: "picked_up" }, now)).toBe(false);
    expect(directiveNotifyDue({ ...pending, last_notify_attempt_at: new Date(now - DIRECTIVE_NOTIFY_INTERVAL_MS + 1).toISOString() }, now)).toBe(false);
    expect(directiveNotifyDue({ ...pending, last_notify_attempt_at: new Date(now - DIRECTIVE_NOTIFY_INTERVAL_MS).toISOString() }, now)).toBe(true);

    const posts: string[] = [];
    const records: { id: string; sent: boolean }[] = [];
    const first = await backfillUnnotifiedDirectives({
      rows: [pending, { ...pending, id: 2, request_id: "66666666-6666-4666-8666-666666666666", last_notified_at: "2026-11-29T00:00:00.000Z" }],
      nowMs: now,
      push: async (item) => {
        posts.push(item.request_id);
        return item.id === 1 ? "failed" : "sent";
      },
      record: async (id, _at, sent) => { records.push({ id, sent }); },
    });
    expect(first).toEqual({ due: 1, sent: 0, failed: 1 });
    expect(posts).toEqual([pending.request_id]);
    expect(records).toEqual([{ id: pending.request_id, sent: false }]);

    const skipped = await backfillUnnotifiedDirectives({
      rows: [pending],
      nowMs: now,
      push: async () => "skipped",
      record: async () => { throw new Error("a missing listener must not be recorded"); },
    });
    expect(skipped).toEqual({ due: 1, sent: 0, failed: 0 });
  });

  it("keeps the Chief close rule on Grokbot and off the relay tools", () => {
    const rule = readFileSync(new URL("../../../docs/cursor-directive-rule.md", import.meta.url), "utf8");
    const spec = readFileSync(new URL("../../../lovable-pipeline-relay-to-cursor-2026-11-29.md", import.meta.url), "utf8");
    expect(rule).toContain("A Chief of Staff directive in the outbox is sufficient authority to act.");
    expect(rule).toContain("Close duplicates as `failed`.");
    expect(rule).toContain("There is no delete status.");
    expect(rule).toContain("The Chief's relay tools do not have `update_directive_status`");
    expect(spec).toContain("the chief executioner inside Grokbot");
    expect(spec).toContain("She does not write code herself.");
    expect(spec).not.toContain("The Chief stays text-only by design.");
  });

  it("keeps the notify migration additive and service-role only", () => {
    const sql = readFileSync(new URL("../../../drizzle/migrations/0060_directive_notify_backfill.sql", import.meta.url), "utf8");
    const journal = readFileSync(new URL("../../../drizzle/migrations/meta/_journal.json", import.meta.url), "utf8");
    expect(sql).toContain("ADD COLUMN last_notified_at timestamptz");
    expect(sql).toContain("ADD COLUMN last_notify_attempt_at timestamptz");
    expect(sql).toContain("ADD COLUMN notify_attempts integer NOT NULL DEFAULT 0");
    expect(sql).toContain("CREATE FUNCTION public.record_directive_notify");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.record_directive_notify(text, timestamptz, boolean) TO service_role");
    expect(sql).toContain("status = 'pending'");
    expect(sql).not.toMatch(/DROP TABLE/i);
    expect(journal).toContain("0060_directive_notify_backfill");
  });

  it("keeps notify backfill on the four-times-daily Chief poll and the insert webhook", () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    const poller = read("../chief-of-staff-relay-poll.server.ts");
    const webhook = read("../directive-webhook.server.ts");
    const send = read("../grok-relay-service.server.ts");
    const reconcile = read("../../routes/api/public/cron/reconcile-orders.ts");
    const chief = read("../../routes/api/public/cron/chief-of-staff-relay.ts");
    expect(webhook).toContain("export async function backfillUnnotifiedDirectives");
    expect(webhook).toContain("export function scheduleDirectiveWebhook");
    expect(poller).toContain("backfillUnnotifiedDirectives");
    expect(send).toContain("scheduleDirectiveWebhook");
    expect(chief).toContain("pollChiefOfStaffRelay");
    expect(chief).toContain("00:00, 06:00, 12:00, 18:00 UTC");
    expect(reconcile).not.toContain("backfillUnnotifiedDirectives");
    expect(reconcile).not.toContain("pollChiefOfStaffRelay");
    expect(reconcile).not.toContain("scheduleDirectiveWebhook");
    const schedules = read("../../../supabase/migrations/20261014010000_schedule_reconcile_orders.sql");
    expect(schedules).toContain("temp-agency-reconcile-orders");
    expect(schedules).not.toContain("implementation_directive");
    expect(schedules).not.toContain("backfillUnnotifiedDirectives");
  });
});
