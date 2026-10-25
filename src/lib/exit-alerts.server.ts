/**
 * Alerts the holder when a live position's exit keeps failing or its native
 * stop cannot be placed: a phone push, an email, and a system_events row with
 * ok=false. Never throws and never blocks the exits engine. Imports no venue
 * order or credential code.
 *
 * The email is reported as sent only when the sender accepted it (returned a
 * message id); otherwise the reason is reported instead.
 */

export type AlertKind = "exit" | "protection";

export interface AlertOutcome {
  readonly pushSent: number;
  readonly emailAccepted: boolean;
  readonly emailNote: string;
}

export function alertText(args: { kind: AlertKind; tempId: number; pair: string; venueName: string; error: string; failures: number }): { title: string; body: string; subject: string } {
  const temp = `TEMP #${String(args.tempId).padStart(4, "0")}`;
  if (args.kind === "protection") {
    return {
      title: `UNPROTECTED: ${args.pair}`,
      subject: `TEMP Agency: ${args.pair} has no stop at ${args.venueName}`,
      body: `${temp}'s ${args.pair} position has no native stop at ${args.venueName}. ${args.venueName} said: ${args.error}. The per-minute check still watches the stop and the app keeps retrying. Open My Desk.`,
    };
  }
  return {
    title: `Exit failed: ${args.pair}`,
    subject: `TEMP Agency: ${args.pair} exit failed ${args.failures} times`,
    body: `${temp} tried to sell ${args.pair} ${args.failures} times in a row and ${args.venueName} refused. ${args.venueName} said: ${args.error}. Retries are now spaced out. Open My Desk.`,
  };
}

export async function alertHolder(args: {
  userId: string;
  positionId: string;
  tempId: number;
  pair: string;
  venue: string;
  kind: AlertKind;
  error: string;
  failures: number;
}): Promise<AlertOutcome> {
  const venueName = args.venue === "kraken" ? "Kraken" : args.venue === "robinhood" ? "Robinhood" : args.venue;
  const text = alertText({ kind: args.kind, tempId: args.tempId, pair: args.pair, venueName, error: args.error, failures: args.failures });
  let pushSent = 0;
  let emailAccepted = false;
  let emailNote = "no email address on the profile";
  try {
    const { logSystemEvent } = await import("@/lib/admin.server");
    await logSystemEvent(args.kind === "exit" ? "exits" : "protective_stop", false, `${args.pair} TEMP #${args.tempId} position ${args.positionId.slice(0, 8)}: ${args.error}`);
  } catch {
    /* a log failure is not a trading failure */
  }
  {
    const { notify } = await import("@/lib/notify.server");
    await notify(args.userId, {
      event: args.kind === "exit" ? { kind: "exit_failed", failures: args.failures } : { kind: "unprotected" },
      title: text.title,
      body: text.body,
      link: "/dashboard#open-positions",
      dedupeKey: `${args.kind}-alert:${args.positionId}:${args.failures}`,
    });
  }
  try {
    const { sendPushToUser } = await import("@/lib/push.server");
    const r = await sendPushToUser(args.userId, { title: text.title, body: text.body, url: "/dashboard", tag: `${args.kind}-alert-${args.positionId}` });
    pushSent = r.sent;
  } catch {
    pushSent = 0;
  }
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: profile } = await supabaseAdmin.from("profiles").select("approval_email").eq("id", args.userId).maybeSingle();
    const to = (profile as { approval_email?: string | null } | null)?.approval_email ?? null;
    if (to) {
      const { sendMail } = await import("@/lib/mail.server");
      const esc = (s: string) => s.replace(/[<>&]/g, "");
      await sendMail({ to, kind: "exit_alert", subject: text.subject, text: text.body, html: `<p>${esc(text.body)}</p>` });
      emailAccepted = true;
      emailNote = "email accepted by the sender";
    }
  } catch (e) {
    emailNote = `email not sent: ${e instanceof Error ? e.message : "sender unavailable"}`;
  }
  return { pushSent, emailAccepted, emailNote };
}
