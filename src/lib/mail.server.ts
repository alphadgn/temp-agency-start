import { logSystemEvent } from "@/lib/admin.server";

export type MailKind = "proposal" | "decision" | "needs_info" | "paused_desk" | "test" | "exit_alert";

/** Acceptance by the sender is not a delivery receipt. Never log recipient or content. */
export async function sendMail(input: { to: string; subject: string; text: string; html: string; kind: MailKind }): Promise<string> {
  const key = process.env["RESEND_API_KEY"];
  const from = process.env["RESEND_FROM"];
  try {
    if (!key || !from) throw new Error("email sender not configured");
    const replyTo = process.env["RESEND_REPLY_TO"];
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        from, to: [input.to], subject: input.subject, text: input.text, html: input.html,
        ...(replyTo ? { reply_to: replyTo } : {}),
      }),
    });
    if (!response.ok) {
      // Provider responses may contain addresses or request data. Never log or surface them.
      throw new Error(response.status === 401 ? "invalid API key" : response.status === 403 ? "domain not verified" : `email sender refused the message (${response.status})`);
    }
    const payload: unknown = await response.json();
    const id = typeof payload === "object" && payload !== null && "id" in payload && typeof payload.id === "string" ? payload.id : "";
    if (!id) throw new Error("email sender returned no message id");
    console.info("[mail]", input.kind, "accepted", id);
    return id;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "email sender unavailable";
    const safeReason = /^(email sender not configured|invalid API key|domain not verified|email sender returned no message id|email sender refused the message \(\d{3}\))$/.test(reason) ? reason : "email sender unavailable";
    console.error("[mail]", input.kind, "failed");
    await logSystemEvent(`mail:${input.kind}`, false, safeReason);
    throw new Error(safeReason);
  }
}

export function senderStatus() {
  const from = process.env["RESEND_FROM"] ?? "";
  const match = /@([a-z0-9.-]+)>?\s*$/i.exec(from);
  return { keyConfigured: Boolean(process.env["RESEND_API_KEY"]), fromDomain: match?.[1] ?? null };
}
/**
 * Test emails have their own counter (3 per hour per account), separate from the
 * Help Desk. The key is an HMAC of the account id, so no raw id is stored.
 */
export async function claimTestEmail(userId: string): Promise<void> {
  const { createHmac } = await import("node:crypto");
  const secret = process.env["TRADING_KEY_ENCRYPTION_KEY"];
  if (!secret) throw new Error("The test email limit could not be checked.");
  const keyHash = createHmac("sha256", secret).update(`mail-test:${userId}`).digest("hex");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await (supabaseAdmin as unknown as { rpc: (f: string, a: object) => Promise<{ data: unknown; error: unknown }> })
    .rpc("claim_mail_test", { p_key_hash: keyHash });
  if (error) throw new Error("The test email limit could not be checked.");
  if (data !== true) throw new Error("Three test emails per hour is the limit. Try again later.");
}
