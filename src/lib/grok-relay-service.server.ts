import {
  sendChiefOfStaffReplySchema,
  sendGrokMessageSchema,
  type SendChiefOfStaffReplyInput,
  type SendGrokMessageInput,
} from "@/domain/grok-relay";
import { type GrokRelayStore, grokRelayStore } from "@/lib/grok-relay-store.server";
import { requestGrokReply, type GrokReplyInput } from "@/lib/grok-reply.server";
import { wakeChiefOfStaffRelay } from "@/lib/grok-relay-wake.server";

export interface GrokRelayDeps {
  store: GrokRelayStore;
  reply: (input: GrokReplyInput) => Promise<string>;
  ready: () => boolean;
  wake?: (thread: string) => Promise<void>;
}
export const defaultGrokRelayDeps: GrokRelayDeps = {
  store: grokRelayStore,
  reply: requestGrokReply,
  ready: () => Boolean(process.env["XAI_API_KEY"]),
  wake: wakeChiefOfStaffRelay,
};

/** Stores approved guidance and returns before any paid model call begins. */
export async function sendApprovedGrokMessage(raw: SendGrokMessageInput, deps: GrokRelayDeps) {
  const input = sendGrokMessageSchema.parse(raw);
  const prior = await deps.store.request(input.request_id);
  if (prior) {
    if (prior.thread !== input.thread || prior.body !== input.body || prior.approval_note !== input.approval_note) throw new Error("request_id already belongs to a different request.");
    return { request: prior, reply: await deps.store.reply(prior.id), duplicate: true, status: "already_recorded" };
  }
  const request = await deps.store.insert({ thread: input.thread, sender: "muse", kind: "message", body: input.body, request_id: input.request_id, approval_note: input.approval_note });
  // Unique request_id is the cross-instance request claim. Only its winner wakes the Chief.
  if (!request) {
    const winner = await deps.store.request(input.request_id);
    if (!winner) throw new Error("Request claim unavailable.");
    return { request: winner, reply: await deps.store.reply(winner.id), duplicate: true, status: "already_recorded" };
  }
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
