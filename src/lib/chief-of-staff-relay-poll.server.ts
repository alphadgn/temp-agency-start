import { relayThread, selectUnansweredMuseGuidance } from "@/domain/grok-relay";
import {
  chiefDirectiveAcknowledgement,
  directiveEscalationBody,
  directiveNeedsEscalation,
  type DirectiveOutbox,
  type ImplementationDirective,
} from "@/domain/implementation-directives";
import { backfillUnnotifiedDirectives } from "@/lib/directive-webhook.server";
import { handleGrokRelayMcpRequest } from "@/lib/grok-relay-http.server";
import { directiveOutbox } from "@/lib/implementation-directives.server";
import { type GrokRelayRow, type GrokRelayStore, grokRelayStore } from "@/lib/grok-relay-store.server";
import { GrokReplyError, requestGrokReply, type GrokReplyInput } from "@/lib/grok-reply.server";

export interface RelayCursorStore {
  get(thread: string): Promise<number>;
  set(thread: string, id: number): Promise<void>;
}

export interface ChiefOfStaffPollDeps {
  token: () => string;
  ready: () => boolean;
  dispatch: (request: Request) => Promise<Response>;
  store: Pick<GrokRelayStore, "claim" | "existingReplyTargets" | "reply" | "recent">;
  cursor: RelayCursorStore;
  reply: (input: GrokReplyInput) => Promise<string>;
  maxPerRun?: number;
  directives?: Pick<DirectiveOutbox, "byRequestIds" | "escalationCandidates"> & Partial<Pick<DirectiveOutbox, "pendingUnnotified" | "recordNotify">>;
  now?: () => Date;
}

export interface ChiefOfStaffPollResult {
  readonly thread: string;
  readonly read: number;
  readonly unanswered: number;
  readonly replied: number;
  readonly failed: number;
  readonly cursor: number;
  readonly skippedReason?: string;
}

function cursorKey(thread: string): string {
  return `chief_of_staff_relay_last_id:${thread}`;
}

const defaultCursorStore: RelayCursorStore = {
  async get(thread) {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin.from("service_config").select("value").eq("key", cursorKey(thread)).maybeSingle();
    const parsed = Number(data?.value ?? 0);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  },
  async set(thread, id) {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("service_config").upsert({ key: cursorKey(thread), value: String(Math.floor(id)) }, { onConflict: "key" });
  },
};

export const defaultChiefOfStaffPollDeps: ChiefOfStaffPollDeps = {
  token: () => process.env["GROK_RELAY_TOKEN"] ?? "",
  ready: () => Boolean(process.env["XAI_API_KEY"]),
  dispatch: (request) => handleGrokRelayMcpRequest(request),
  store: grokRelayStore,
  cursor: defaultCursorStore,
  reply: requestGrokReply,
  maxPerRun: 5,
  directives: directiveOutbox,
};

async function parseMcpToolJson<T>(response: Response, tool: string): Promise<T> {
  if (!response.ok) throw new Error(`MCP ${tool} failed (HTTP ${response.status}).`);
  const raw = await response.text();
  const contentType = response.headers.get("content-type") ?? "";
  const payloadText = contentType.includes("text/event-stream")
    ? raw.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).filter(Boolean).pop() ?? ""
    : raw;
  const rpc = JSON.parse(payloadText) as {
    error?: { message?: string };
    result?: { isError?: boolean; content?: { type?: string; text?: string }[] };
  };
  if (rpc.error) throw new Error(rpc.error.message ?? `MCP ${tool} error.`);
  const text = rpc.result?.content?.find((item) => item.type === "text" && typeof item.text === "string")?.text;
  if (!text) throw new Error(`MCP ${tool} returned no content.`);
  return JSON.parse(text) as T;
}

async function callMcpTool<T>(
  deps: Pick<ChiefOfStaffPollDeps, "dispatch">,
  origin: string,
  token: string,
  id: number,
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  const request = new Request(`${origin.replace(/\/$/, "")}/api/public/grok-relay-mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
  });
  return parseMcpToolJson<T>(await deps.dispatch(request), name);
}

/**
 * Chief of Staff relay poller. The route wakes it before each bell scan and
 * keeps it idle while the scan runs. The four-times-daily UTC cycle is retired.
 * Calls read_messages on /api/public/grok-relay-mcp for thread "main",
 * checks for unanswered Muse guidance, and posts research-only replies via send_message.
 */
export async function pollChiefOfStaffRelay(
  options: { thread?: string; origin?: string } = {},
  deps: ChiefOfStaffPollDeps = defaultChiefOfStaffPollDeps,
): Promise<ChiefOfStaffPollResult> {
  const thread = relayThread.parse(options.thread);
  const origin = options.origin || "https://tempagency.wtf";
  const token = deps.token();
  if (deps.directives?.pendingUnnotified && deps.directives.recordNotify) {
    try {
      const now = deps.now?.() ?? new Date();
      const rows = await deps.directives.pendingUnnotified(now);
      await backfillUnnotifiedDirectives({
        rows,
        nowMs: now.getTime(),
        record: (requestId, atIso, sent) => deps.directives!.recordNotify!(requestId, atIso, sent),
      });
    } catch (error) {
      console.error("[grok-relay] directive notify backfill failed", error instanceof Error ? error.message : "unknown error");
    }
  }
  const cursor = await deps.cursor.get(thread);
  if (!token) {
    return { thread, read: 0, unanswered: 0, replied: 0, failed: 0, cursor, skippedReason: "GROK_RELAY_TOKEN not configured" };
  }

  let rpcId = 1;
  // Escalation runs on the four-times-daily poll and the approved-enqueue wake.
  // A single-request call does not repeat a stall notice. The one-minute
  // reconciliation run does not call this function.
  const escalateStale = (deps.maxPerRun ?? 5) > 1;
  const escalate = async () => {
    if (!escalateStale || !deps.directives) return;
    const now = deps.now?.() ?? new Date();
    const seen = new Set<string>();
    let candidates: ImplementationDirective[] = [];
    try {
      candidates = await deps.directives.escalationCandidates(now);
    } catch (error) {
      console.error("[grok-relay] directive escalation lookup failed", error instanceof Error ? error.message : "unknown error");
      return;
    }
    for (const row of candidates) {
      if (row.thread !== thread) continue;
      if (!directiveNeedsEscalation(row, now.getTime())) continue;
      if (seen.has(row.request_id)) continue;
      seen.add(row.request_id);
      try {
        await callMcpTool(deps, origin, token, rpcId++, "send_message", {
          sender: "chief_of_staff",
          thread: row.thread,
          kind: "escalation",
          body: directiveEscalationBody(row, now.getTime()),
        });
      } catch (error) {
        console.error("[grok-relay] directive escalation failed", error instanceof Error ? error.message : "unknown error");
      }
    }
  };

  const messages = await callMcpTool<GrokRelayRow[]>(deps, origin, token, rpcId++, "read_messages", {
    thread,
    after_id: cursor,
    limit: 100,
  });
  if (!messages.length) {
    await escalate();
    return { thread, read: 0, unanswered: 0, replied: 0, failed: 0, cursor };
  }

  const museIds = messages.filter((m) => m.sender === "muse" && m.kind === "message").map((m) => m.id);
  const existingTargets = await deps.store.existingReplyTargets(museIds);
  const allUnanswered = selectUnansweredMuseGuidance(messages, existingTargets, messages.length);
  const maxPerRun = Math.max(1, deps.maxPerRun ?? 5);
  const batch = allUnanswered.slice(0, maxPerRun);
  const highestReadId = messages.reduce((max, row) => Math.max(max, row.id), cursor);

  if (!batch.length) {
    if (highestReadId > cursor) await deps.cursor.set(thread, highestReadId);
    await escalate();
    return { thread, read: messages.length, unanswered: 0, replied: 0, failed: 0, cursor: highestReadId };
  }

  const requestIds = batch.flatMap((msg) => msg.request_id ? [msg.request_id] : []);
  const directiveByRequest = new Map<string, ImplementationDirective>();
  if (deps.directives && requestIds.length) {
    for (const row of await deps.directives.byRequestIds(requestIds)) directiveByRequest.set(row.request_id, row);
  }
  const researchLeft = batch.some((msg) => !msg.request_id || !directiveByRequest.has(msg.request_id));

  let context: Record<string, unknown> = {};
  let recentHistory: GrokRelayRow[] = [];
  if (researchLeft) {
    if (!deps.ready()) {
      await escalate();
      return { thread, read: messages.length, unanswered: allUnanswered.length, replied: 0, failed: 0, cursor, skippedReason: "XAI_API_KEY not configured" };
    }
    [context, recentHistory] = await Promise.all([
      callMcpTool<Record<string, unknown>>(deps, origin, token, rpcId++, "get_think_tank_context", {}),
      deps.store.recent(thread, 12),
    ]);
  }

  let replied = 0;
  let failed = 0;
  let blocked = false;
  let lastHandledId = cursor;
  for (const msg of batch) {
    if (await deps.store.reply(msg.id)) {
      lastHandledId = Math.max(lastHandledId, msg.id);
      continue;
    }
    // A cross-instance lease prevents a background wake and a scheduled poll
    // from making overlapping paid calls for the same immutable request.
    if (!await deps.store.claim(msg.id)) {
      blocked = true;
      break;
    }
    if (await deps.store.reply(msg.id)) {
      lastHandledId = Math.max(lastHandledId, msg.id);
      continue;
    }
    const directive = msg.request_id ? directiveByRequest.get(msg.request_id) ?? null : null;
    try {
      if (directive) {
        await callMcpTool(deps, origin, token, rpcId++, "send_message", {
          sender: "chief_of_staff",
          thread,
          reply_to: msg.id,
          kind: "reply",
          body: chiefDirectiveAcknowledgement(directive),
        });
      } else {
        const history = recentHistory.slice(-12).map(({ sender, body, created_at }) => ({ sender, body, created_at }));
        const replyBody = await deps.reply({ body: msg.body, history, context });
        await callMcpTool(deps, origin, token, rpcId++, "send_message", {
          sender: "chief_of_staff",
          thread,
          reply_to: msg.id,
          kind: "reply",
          body: replyBody,
        });
      }
      replied += 1;
    } catch (error) {
      const detail = directive
        ? "The outbox acknowledgement was not stored. No code was written, filed, amended, or deployed."
        : error instanceof GrokReplyError ? error.message : "The scheduled research reply did not complete.";
      const suffix = directive ? "" : " No trades or strategy changes were made. This request will not call xAI again.";
      await callMcpTool(deps, origin, token, rpcId++, "send_message", {
        sender: "chief_of_staff",
        thread,
        reply_to: msg.id,
        kind: "failure",
        body: `${detail}${suffix}`,
      });
      failed += 1;
    }
    lastHandledId = Math.max(lastHandledId, msg.id);
  }

  // Stop before a capped or actively claimed request so a later run can finish the queue.
  const nextCursor = blocked || allUnanswered.length > batch.length ? lastHandledId : Math.max(highestReadId, lastHandledId);
  if (nextCursor > cursor) await deps.cursor.set(thread, nextCursor);
  await escalate();
  return { thread, read: messages.length, unanswered: allUnanswered.length, replied, failed, cursor: nextCursor };
}