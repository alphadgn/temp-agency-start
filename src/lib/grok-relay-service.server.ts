import {
  sendChiefOfStaffReplySchema,
  sendGrokMessageSchema,
  type SendChiefOfStaffReplyInput,
  type SendGrokMessageInput,
} from "@/domain/grok-relay";
import { type GrokRelayStore, grokRelayStore } from "@/lib/grok-relay-store.server";
import { requestGrokReply, GrokReplyError, type GrokReplyInput } from "@/lib/grok-reply.server";

export interface GrokRelayDeps {
  store: GrokRelayStore;
  reply: (input: GrokReplyInput) => Promise<string>;
  ready: () => boolean;
}
export const defaultGrokRelayDeps: GrokRelayDeps = {
  store: grokRelayStore, reply: requestGrokReply, ready: () => Boolean(process.env["XAI_API_KEY"]),
};
export async function sendApprovedGrokMessage(raw: SendGrokMessageInput, deps: GrokRelayDeps, signal?: AbortSignal) {
  const input = sendGrokMessageSchema.parse(raw);
  const prior = await deps.store.request(input.request_id);
  if (prior) {
    if (prior.thread !== input.thread || prior.body !== input.body || prior.approval_note !== input.approval_note) throw new Error("request_id already belongs to a different request.");
    return { request: prior, reply: await deps.store.reply(prior.id), duplicate: true, status: "already_recorded" };
  }
  if (input.delivery === "scheduled") {
    const queued = await deps.store.insert({ thread: input.thread, sender: "muse", kind: "message", body: input.body, request_id: input.request_id, approval_note: input.approval_note });
    if (!queued) {
      const winner = await deps.store.request(input.request_id);
      if (!winner) throw new Error("Request claim unavailable.");
      return { request: winner, reply: await deps.store.reply(winner.id), duplicate: true, status: "already_recorded" };
    }
    return { request: queued, reply: null, duplicate: false, status: "queued" };
  }
  if (!deps.ready()) throw new Error("The xAI key is not configured. Grok remains asleep.");
  const [context, all] = await Promise.all([deps.store.context(), deps.store.recent(input.thread, 12)]);
  const request = await deps.store.insert({ thread: input.thread, sender: "muse", kind: "message", body: input.body, request_id: input.request_id, approval_note: input.approval_note });
  // Unique request_id is the cross-instance claim. Losing a race never calls xAI.
  if (!request) {
    const winner = await deps.store.request(input.request_id);
    if (!winner) throw new Error("Request claim unavailable.");
    return { request: winner, reply: await deps.store.reply(winner.id), duplicate: true, status: "already_recorded" };
  }
  try {
    const replyInput: GrokReplyInput = { body: input.body, history: all.slice(-12).map(({ sender, body, created_at }) => ({ sender, body, created_at })), context, ...(signal ? { signal } : {}) };
    const body = await deps.reply(replyInput);
    const reply = await deps.store.insert({ thread: input.thread, sender: "grok", kind: "reply", body, reply_to: request.id });
    if (!reply) throw new Error("Reply was not stored.");
    return { request, reply, duplicate: false, status: "replied" };
  } catch (error) {
    const detail = error instanceof GrokReplyError ? error.message : "The research request did not complete.";
    const reply = await deps.store.insert({ thread: input.thread, sender: "grok", kind: "failure", reply_to: request.id, body: `${detail} No trades or strategy changes were made. This request will not call xAI again; review it before submitting a new approved request.` });
    return { request, reply, duplicate: false, status: "failed" };
  }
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
