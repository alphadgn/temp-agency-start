import { createHash, createHmac } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createOpenAI } from "@ai-sdk/openai";
import { convertToModelMessages, streamText, type UIMessage } from "ai";
import { z } from "zod";
import guide from "@/content/help-desk-guide.md?raw";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { createLovableAiGatewayRunIdFetch, getLovableAiGatewayRunId, withLovableAiGatewayRunIdHeader } from "./help-desk-run-id.server.ts";

const MAX_BODY = 80_000;
const inputSchema = z.object({
  messages: z.array(z.object({ id: z.string(), role: z.enum(["user", "assistant"]), parts: z.array(z.unknown()) }).passthrough()).min(1).max(100),
  path: z.string().max(180),
});

function scrub(text: string): { text: string; removed: boolean } {
  let removed = false;
  const replace = (pattern: RegExp) => {
    text = text.replace(pattern, () => { removed = true; return "[sensitive information removed]"; });
  };
  replace(/\b(?:0x)?[a-fA-F0-9]{64}\b/g);
  replace(/\b(?:sk|pk|api|secret|key)[-_][A-Za-z0-9_+/=-]{16,}\b/gi);
  replace(/\b(?:api[_ -]?key|secret|private[_ -]?key|password|seed phrase|recovery phrase|mnemonic)\s*[:=]\s*[^\s,;]+(?:\s+[a-z]+){0,23}/gi);
  replace(/\b(?:[a-z]{3,}\s+){11,23}[a-z]{3,}\b/gi);
  replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g);
  replace(/\b0x[a-fA-F0-9]{40}\b/g);
  return { text, removed };
}

function errorResponse(message: string, status: number): Response {
  return new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

async function authenticatedUser(request: Request): Promise<string | null> {
  const auth = request.headers.get("authorization");
  if (!auth) return null;
  if (!auth.startsWith("Bearer ")) throw new Error("Invalid session");
  const token = auth.slice(7);
  if (token.split(".").length !== 3) throw new Error("Invalid session");
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) throw new Error("Auth unavailable");
  const client = createClient(url, key, { auth: { persistSession: false }, global: { fetch: (input, init) => {
    const headers = new Headers(init?.headers);
    if (headers.get("Authorization") === `Bearer ${key}`) headers.delete("Authorization");
    headers.set("apikey", key);
    return fetch(input, { ...init, headers });
  } } });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) throw new Error("Invalid session");
  return data.user.id;
}

export async function handleHelpDesk(request: Request): Promise<Response> {
  if (request.headers.get("origin") && new URL(request.headers.get("origin") ?? "").host !== new URL(request.url).host) return errorResponse("This request must come from TEMP Agency.", 403);
  const key = process.env["LOVABLE_API_KEY"];
  if (!key) return errorResponse("The Help Desk is not configured yet.", 503);
  let userId: string | null;
  try { userId = await authenticatedUser(request); }
  catch { return errorResponse("Your session has expired. Reconnect your wallet and try again.", 401); }
  const body = await request.text();
  if (body.length > MAX_BODY) return errorResponse("That conversation is too long. Refresh the page to start again.", 400);
  let parsed: z.infer<typeof inputSchema>;
  try { parsed = inputSchema.parse(JSON.parse(body)); }
  catch { return errorResponse("That message could not be read.", 400); }
  const incoming = parsed.messages.slice(-12);
  if (incoming.at(-1)?.role !== "user") return errorResponse("Send a question to continue.", 400);
  const cleaned: UIMessage[] = [];
  let removed = false;
  for (const m of incoming) {
    const parts = m.parts.filter((p): p is { type: "text"; text: string } => typeof p === "object" && p !== null && "type" in p && p.type === "text" && "text" in p && typeof p.text === "string");
    const value = parts.map((p) => p.text).join("\n");
    if (!value || value.length > 2_000) return errorResponse("Each message must be 2,000 characters or less.", 400);
    const safe = scrub(value); removed ||= safe.removed;
    cleaned.push({ id: m.id, role: m.role, parts: [{ type: "text", text: safe.text }] });
  }
  const ip = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const fingerprint = createHmac("sha256", key).update(userId ? `user:${userId}` : `ip:${ip}`).digest("hex");
  const { data: accepted, error: limitError } = await supabaseAdmin.rpc("claim_help_desk_message", { p_identity_hash: fingerprint, p_limit: userId ? 40 : 15 });
  if (limitError) return errorResponse("The Help Desk is temporarily unavailable. Please try again later.", 503);
  if (!accepted) return errorResponse("You've reached the Help Desk hourly limit. Please try again in an hour.", 429);
  const runIdFetch = createLovableAiGatewayRunIdFetch(getLovableAiGatewayRunId(request));
  const provider = createOpenAI({ baseURL: "https://ai.gateway.lovable.dev/v1", apiKey: key, headers: { "Lovable-API-Key": key, "X-Lovable-AIG-SDK": "vercel-ai-sdk" }, fetch: runIdFetch.fetch });
  const path = /^\/[a-z0-9/_.$-]*$/i.test(parsed.path) ? parsed.path : "/";
  const system = `You are the TEMP Agency Help Desk. Answer only questions about how TEMP Agency works, where to find things, what settings mean and troubleshooting. Be brief and use numbered steps where helpful. Only use the guide below. If unsure, say so and point to the closest app page. Never give financial, investment, tax or legal advice, recommend buying, selling or holding an asset or NFT, suggest a strategy or settings to make money, or predict prices. Politely decline and explain what the setting does instead. Never claim you took any account action. Never ask for or accept private keys, seed phrases, API secrets or passwords; warn users who offer them. Redirect off-topic questions. Do not invent features. Use only internal app links in markdown. Current path: ${path}; signed in: ${Boolean(userId)}. ${removed ? "Sensitive information was removed from this conversation; warn the user not to share secrets." : ""}\n\n${guide}`;
  try {
    const result = streamText({ model: provider.responses("openai/gpt-6-astra"), system, messages: await convertToModelMessages(cleaned), abortSignal: request.signal, maxRetries: 0,
      providerOptions: { openai: { forceReasoning: true, reasoningEffort: "medium", reasoningSummary: "auto", store: false, include: ["reasoning.encrypted_content"] } },
    });
    const response = result.toUIMessageStreamResponse({ originalMessages: cleaned, sendReasoning: false, onError: (error) => {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 402) return "The workspace is out of AI credits. Add credits in Settings, Plans & credits.";
      if (status === 429) return "The Help Desk is busy. Try again in a minute.";
      if (status === 403) return "The AI service is unavailable for this workspace. Please contact the workspace administrator.";
      return "The Help Desk could not finish this answer. Please try again later.";
    } });
    const wrapped = await withLovableAiGatewayRunIdHeader(response, runIdFetch);
    wrapped.headers.set("Cache-Control", "no-store");
    if (removed) wrapped.headers.set("X-Help-Desk-Scrubbed", "true");
    return wrapped;
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 402) return errorResponse("The workspace is out of AI credits. Add credits in Settings, Plans & credits.", 402);
    if (status === 429) return errorResponse("The Help Desk is busy. Try again in a minute.", 429);
    if (status === 403) return errorResponse("The AI service is unavailable for this workspace.", 403);
    if (request.signal.aborted) return errorResponse("Request stopped.", 499);
    return errorResponse("The Help Desk could not answer right now.", 503);
  }
}
