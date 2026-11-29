import { GROK_RESEARCH_INSTRUCTIONS } from "@/domain/grok-relay";
import { scrubMusePayload } from "@/domain/muse-qc";

export const GROK_REPLY_TIMEOUT_MS = 120000;
export const GROK_REPLY_CONTEXT_CHAR_LIMIT = 60000;
export const GROK_REPLY_MAX_TOKENS = 1000;
export interface GrokReplyInput { body: string; history: unknown; context: unknown; signal?: AbortSignal }
export class GrokReplyError extends Error {}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** Keeps the complete approved directive while bounding supporting evidence as valid JSON. */
export function grokReplyUserContent(input: GrokReplyInput): string {
  const history = Array.isArray(input.history) ? input.history.slice(-6).map((item) => {
    const row = record(item);
    const body = typeof row["body"] === "string" ? row["body"] : "";
    return { ...row, body: body.length > 6000 ? `${body.slice(0, 6000)} [older history truncated]` : body };
  }) : [];
  const context = record(input.context);
  for (const rows of [8, 4, 2, 0]) {
    const bounded: Record<string, unknown> = { ...context };
    for (const key of ["packets", "report_market_conditions", "latest_market_conditions"]) {
      if (Array.isArray(bounded[key])) bounded[key] = bounded[key].slice(0, rows);
    }
    bounded["context_window"] = `Model-call evidence window: at most ${rows} newest rows per evidence collection and six recent history rows. Omitted rows remain available through get_think_tank_context. The complete current guidance is never truncated.`;
    const content = JSON.stringify({ guidance: input.body, thread_history: history, think_tank: bounded });
    if (content.length <= GROK_REPLY_CONTEXT_CHAR_LIMIT) return content;
  }
  throw new GrokReplyError("The Think Tank context is too large for a bounded research request.");
}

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
      { role: "user", content: grokReplyUserContent(input) },
    ], max_tokens: GROK_REPLY_MAX_TOKENS, reasoning_effort: "low", stream: false }),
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
