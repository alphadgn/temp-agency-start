import { GROK_RESEARCH_INSTRUCTIONS } from "@/domain/grok-relay";
import { scrubMusePayload } from "@/domain/muse-qc";

export const GROK_REPLY_TIMEOUT_MS = 120000;
export interface GrokReplyInput { body: string; history: unknown; context: unknown; signal?: AbortSignal }
export class GrokReplyError extends Error {}
export async function requestGrokReply(input: GrokReplyInput, fetchImpl: typeof fetch = fetch): Promise<string> {
  const key = process.env["XAI_API_KEY"];
  if (!key) throw new Error("The xAI key is not configured.");
  const model = process.env["GROK_RELAY_MODEL"] || "grok-4.7";
  const timeout = AbortSignal.timeout(GROK_REPLY_TIMEOUT_MS);
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
  const response = await fetchImpl("https://api.x.ai/v1/chat/completions", {
    method: "POST", redirect: "manual", signal,
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model, messages: [
      { role: "system", content: GROK_RESEARCH_INSTRUCTIONS },
      { role: "user", content: JSON.stringify({ guidance: input.body, thread_history: input.history, think_tank: input.context }).slice(0, 90000) },
    ], max_tokens: 3000, stream: false }),
  }).catch(() => { throw new GrokReplyError("The xAI research request timed out or was interrupted."); });
  if (!response.ok) throw new GrokReplyError(`xAI request failed (HTTP ${response.status}). No research result was produced.`);
  const raw: unknown = await response.json();
  const parsed = raw && typeof raw === "object" ? raw as { choices?: { message?: { content?: unknown } }[] } : {};
  const body = parsed.choices?.[0]?.message?.content;
  if (typeof body !== "string" || !body.trim()) throw new GrokReplyError("xAI returned no research reply.");
  // Apply the shared PII scrub per bounded chunk without truncating a detailed reply to 500 characters.
  const clean = body.slice(0, 18000).match(/[\s\S]{1,400}/g)?.map(chunk => String(scrubMusePayload(chunk))).join("") ?? "";
  return clean.replace(/\u2014/g, "; ");
}
