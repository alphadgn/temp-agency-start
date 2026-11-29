import { z } from "zod";
import {
  relayThread,
  sendChiefOfStaffReplySchema,
  sendGrokMessageSchema,
  sendMessageToolShape,
  type SendChiefOfStaffReplyInput,
  type SendGrokMessage,
  type SendGrokMessageInput,
} from "@/domain/grok-relay";
import { directiveTitleFromBody, type DirectiveOutbox } from "@/domain/implementation-directives";
import { type GrokRelayStore, grokRelayStore } from "@/lib/grok-relay-store.server";
import { requestGrokReply, type GrokReplyInput } from "@/lib/grok-reply.server";
import { wakeChiefOfStaffRelay } from "@/lib/grok-relay-wake.server";
import { directiveOutbox } from "@/lib/implementation-directives.server";
import { scheduleDirectiveWebhook } from "@/lib/directive-webhook.server";

export interface GrokRelayDeps {
  store: GrokRelayStore;
  reply: (input: GrokReplyInput) => Promise<string>;
  ready: () => boolean;
  wake?: (thread: string) => Promise<void>;
  directives?: DirectiveOutbox;
}
export const defaultGrokRelayDeps: GrokRelayDeps = {
  store: grokRelayStore,
  reply: requestGrokReply,
  ready: () => Boolean(process.env["XAI_API_KEY"]),
  wake: wakeChiefOfStaffRelay,
  directives: directiveOutbox,
};

const relaySendSchema = z.object(sendMessageToolShape);
export type RelaySendInput = z.input<typeof relaySendSchema>;

async function ensureDirective(deps: GrokRelayDeps, input: SendGrokMessage, sourceMessageId: number) {
  if (input.kind !== "implementation_directive") return;
  const outbox = deps.directives ?? directiveOutbox;
  const row = await outbox.insert({
    request_id: input.request_id,
    source_message_id: sourceMessageId,
    thread: input.thread,
    title: directiveTitleFromBody(input.body),
    body: input.body,
  });
  if (row.inserted) scheduleDirectiveWebhook(row);
}

/** Stores approved guidance and returns before any paid model call begins. */
export async function sendApprovedGrokMessage(raw: SendGrokMessageInput, deps: GrokRelayDeps) {
  const input = sendGrokMessageSchema.parse(raw);
  const prior = await deps.store.request(input.request_id);
  if (prior) {
    if (prior.thread !== input.thread || prior.body !== input.body || prior.approval_note !== input.approval_note) throw new Error("request_id already belongs to a different request.");
    await ensureDirective(deps, input, prior.id);
    return { request: prior, reply: await deps.store.reply(prior.id), duplicate: true, status: "already_recorded" };
  }
  const request = await deps.store.insert({ thread: input.thread, sender: "muse", kind: "message", body: input.body, request_id: input.request_id, approval_note: input.approval_note });
  // Unique request_id is the cross-instance request claim. Only its winner wakes the Chief.
  if (!request) {
    const winner = await deps.store.request(input.request_id);
    if (!winner) throw new Error("Request claim unavailable.");
    await ensureDirective(deps, input, winner.id);
    return { request: winner, reply: await deps.store.reply(winner.id), duplicate: true, status: "already_recorded" };
  }
  await ensureDirective(deps, input, request.id);
  let background = false;
  try {
    await deps.wake?.(input.thread);
    background = Boolean(deps.wake);
  } catch (error) {
    // The durable request remains queued for the existing four-times-daily fallback.
    console.error("[grok-relay] background wake failed", error instanceof Error ? error.message : "unknown error");
  }
  return { request, reply: null, duplicate: false, status: "queued", background };
}

/** Records a Chief of Staff reply in the same thread without waking xAI. */
export async function postChiefOfStaffReply(raw: SendChiefOfStaffReplyInput, deps: Pick<GrokRelayDeps, "store">) {
  const input = sendChiefOfStaffReplySchema.parse(raw);
  const target = await deps.store.byId(input.reply_to);
  if (!target || target.thread !== input.thread || target.sender !== "muse") {
    throw new Error("reply_to must reference an existing Muse message in the same thread.");
  }
  const inserted = await deps.store.insert({
    thread: input.thread,
    sender: "chief_of_staff",
    kind: input.kind,
    body: input.body,
    reply_to: input.reply_to,
  });
  if (!inserted) {
    const existing = await deps.store.reply(input.reply_to);
    if (!existing) throw new Error("Reply was not stored.");
    return { request: target, reply: existing, duplicate: true, status: "already_recorded" };
  }
  return { request: target, reply: inserted, duplicate: false, status: input.kind === "failure" ? "failed" : "replied" };
}

/** Stall notice on the thread. Stored as a Chief message because the relay kind check has no escalation value. No xAI call. */
export async function postChiefOfStaffEscalation(
  raw: { body: string; thread?: string },
  deps: Pick<GrokRelayDeps, "store">,
) {
  const thread = relayThread.parse(raw.thread);
  const body = z.string().trim().min(1).max(20000).parse(raw.body);
  const inserted = await deps.store.insert({ thread, sender: "chief_of_staff", kind: "message", body });
  if (!inserted) throw new Error("Escalation was not stored.");
  return { request: null, reply: inserted, duplicate: false, status: "escalated" as const };
}

/** Routes one send_message call. The directive marker is visible here and is not stored on the relay row. */
export async function routeGrokSend(raw: RelaySendInput, deps: GrokRelayDeps) {
  const input = relaySendSchema.parse(raw);
  if (input.sender === "chief_of_staff") {
    if (input.kind === "escalation") return postChiefOfStaffEscalation({ body: input.body, thread: input.thread }, deps);
    if (input.kind === "implementation_directive") throw new Error("Chief of Staff replies cannot be implementation directives.");
    return postChiefOfStaffReply({
      sender: "chief_of_staff",
      body: input.body,
      thread: input.thread,
      reply_to: input.reply_to as number,
      ...(input.kind ? { kind: input.kind } : {}),
    }, deps);
  }
  if (input.kind && input.kind !== "implementation_directive") {
    throw new Error("Muse send_message only accepts kind implementation_directive.");
  }
  return sendApprovedGrokMessage({
    body: input.body,
    thread: input.thread,
    request_id: input.request_id as string,
    approved: input.approved as true,
    approval_note: input.approval_note as string,
    delivery: input.delivery,
    ...(input.kind === "implementation_directive" ? { kind: "implementation_directive" as const } : {}),
  }, deps);
}
