import type { ImplementationDirective } from "@/domain/implementation-directives";

export const DIRECTIVE_WEBHOOK_TIMEOUT_MS = 5000;

function webhookEnv(): { url: string; secret: string } | null {
  const url = process.env["DIRECTIVE_WEBHOOK_URL"]?.trim();
  const secret = process.env["DIRECTIVE_WEBHOOK_SECRET"]?.trim();
  if (!url || !secret) return null;
  return { url, secret };
}

/** One JSON POST for a newly inserted outbox row. Missing env, HTTP failure, and timeout are logged and swallowed. */
export async function pushNewDirective(
  row: ImplementationDirective,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = DIRECTIVE_WEBHOOK_TIMEOUT_MS,
): Promise<void> {
  const env = webhookEnv();
  if (!env) return;
  try {
    const response = await fetchImpl(env.url, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Authorization: `Bearer ${env.secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        event: "implementation_directive.created",
        outbox_id: row.id,
        request_id: row.request_id,
        title: row.title,
        source_message_id: row.source_message_id,
        created_at: row.created_at,
      }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown error";
    console.error("[grok-relay] directive webhook failed", row.request_id, detail);
  }
}

/** Starts the POST without waiting for it. A worker lifetime hook keeps it alive in production. */
export function scheduleDirectiveWebhook(row: ImplementationDirective): void {
  const task = pushNewDirective(row);
  void retainDirectiveWebhook(task);
}

async function retainDirectiveWebhook(task: Promise<void>): Promise<void> {
  try {
    const { waitUntil } = await import("cloudflare:workers");
    waitUntil(task);
  } catch {
    // Node has no worker lifetime hook. The POST is already running.
  }
}
