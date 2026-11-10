import type { NotifyEvent, Severity } from "@/domain/notifications";

/**
 * The in-app notification feed. One row per event (unique per holder and
 * dedupe key, so retries never duplicate). Failures are logged and never
 * block trading.
 */

export interface NotifyInput {
  readonly event: NotifyEvent;
  readonly title: string;
  readonly body: string;
  readonly link?: string | null;
  readonly dedupeKey: string;
}

export async function notify(userId: string, n: NotifyInput): Promise<void> {
  try {
    const { severityOf } = await import("@/domain/notifications");
    const severity: Severity = severityOf(n.event);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("notifications")
      .upsert(
        { user_id: userId, severity, kind: n.event.kind, title: n.title.slice(0, 200), body: n.body.slice(0, 1000), link: n.link ?? null, dedupe_key: n.dedupeKey.slice(0, 300) },
        { onConflict: "user_id,dedupe_key", ignoreDuplicates: true },
      );
    if (error) console.error("[notify]", error.message);
  } catch (e) {
    console.error("[notify]", e instanceof Error ? e.message : e);
  }
}

export interface NotificationPrefs {
  readonly proposalsEmail: boolean;
  readonly proposalsPush: boolean;
  readonly showFloatingButton: boolean;
}

export const DEFAULT_PREFS: NotificationPrefs = { proposalsEmail: true, proposalsPush: true, showFloatingButton: true };

export async function prefsFor(userId: string): Promise<NotificationPrefs> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin.from("notification_prefs").select("proposals_email,proposals_push,show_floating_button").eq("user_id", userId).maybeSingle();
    if (!data) return DEFAULT_PREFS;
    return { proposalsEmail: data.proposals_email, proposalsPush: data.proposals_push, showFloatingButton: data.show_floating_button };
  } catch {
    return DEFAULT_PREFS;
  }
}

/**
 * A new proposal reaches every channel the holder selected: always in the
 * app (My Desk and the notifications button), a push when "proposals by
 * push" is on and a phone is subscribed. Email is sent by the desk itself
 * when "proposals by email" is on (see `emailing` in desk-run.server.ts).
 */
export async function notifyProposal(userId: string, p: { proposalId: string; mode: "live" | "paper"; title: string; automatic: boolean }): Promise<void> {
  const body = p.automatic ? "Automatic is on: the server decides it inside your caps." : "Waiting for your decision on My Desk.";
  await notify(userId, { event: { kind: "proposal", mode: p.mode }, title: `${p.mode === "paper" ? "PAPER " : ""}Proposal: ${p.title}`, body, link: `/dashboard#proposal-${p.proposalId}`, dedupeKey: `proposal:${p.proposalId}` });
  try {
    const prefs = await prefsFor(userId);
    if (!prefs.proposalsPush) return;
    const { sendPushToUser } = await import("@/lib/push.server");
    await sendPushToUser(userId, { title: `${p.mode === "paper" ? "PAPER " : ""}New proposal`, body: `${p.title}. ${body}`, url: "/dashboard#proposals", tag: `proposal-${p.proposalId}` });
  } catch (e) {
    console.error("[notify:proposal push]", e instanceof Error ? e.message : e);
  }
}

/**
 * A Playbook match for LIVE: a proposal notice in the app (and by push when
 * "proposals by push" is on). Nothing is placed; the holder decides.
 */
export async function notifyPlaybookProposal(userId: string, p: { signalKey: string; title: string; body: string }): Promise<void> {
  await notify(userId, { event: { kind: "proposal", mode: "live" }, title: `Playbook proposal: ${p.title}`, body: p.body, link: "/strategy/kraken/crypto#playbook", dedupeKey: `playbook:${p.signalKey}` });
  try {
    const prefs = await prefsFor(userId);
    if (!prefs.proposalsPush) return;
    const { sendPushToUser } = await import("@/lib/push.server");
    await sendPushToUser(userId, { title: "Playbook proposal", body: `${p.title}. ${p.body}`, url: "/strategy/kraken/crypto#playbook", tag: `playbook-${p.signalKey}` });
  } catch (e) {
    console.error("[notify:playbook push]", e instanceof Error ? e.message : e);
  }
}
