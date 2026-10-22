import type { FillPayload } from "@/domain/fills";
import { fillPushMessage, type ExitReason, type PushMessage } from "@/domain/push-message";

/**
 * Sends Web Push notifications to a holder's subscribed phones. Never throws
 * to its caller and never blocks trading: every failure is logged to
 * system_events ("push") and the trade carries on. Imports no venue order or
 * credential code.
 */

const SUBJECT = "https://tempagency.wtf";

async function db() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

async function keys() {
  const secret = process.env["VAPID_PRIVATE_KEY"];
  if (!secret) return null;
  const { vapidKeysFromSecret } = await import("@/lib/webpush.server");
  return vapidKeysFromSecret(secret);
}

/** The public half of the VAPID key, for the browser's subscribe call. null when the key is not set. */
export async function vapidPublicKey(): Promise<string | null> {
  try {
    const k = await keys();
    if (!k) return null;
    const { b64uEncode } = await import("@/lib/webpush.server");
    return b64uEncode(k.publicKey);
  } catch {
    return null;
  }
}

async function logPush(ok: boolean, detail: string) {
  try {
    const { logSystemEvent } = await import("@/lib/admin.server");
    await logSystemEvent("push", ok, detail.slice(0, 400));
  } catch {
    // A log failure is not a trading failure.
  }
}

/** Send one message to every subscription of a holder (or one endpoint). */
export async function sendPushToUser(userId: string, msg: PushMessage, opts: { endpoint?: string } = {}): Promise<{ sent: number; failed: number; reasons: string[] }> {
  const out = { sent: 0, failed: 0, reasons: [] as string[] };
  try {
    const k = await keys();
    if (!k) {
      out.reasons.push("phone notifications are not configured on the server (VAPID_PRIVATE_KEY is missing)");
      await logPush(false, "VAPID_PRIVATE_KEY is not set");
      return out;
    }
    const d = await db();
    let q = d.from("push_subscriptions").select("id,endpoint,p256dh,auth,failures").eq("user_id", userId);
    if (opts.endpoint) q = q.eq("endpoint", opts.endpoint);
    const { data: subs } = await q;
    if (!subs || subs.length === 0) {
      out.reasons.push("no phone is subscribed");
      return out;
    }
    const { encryptPush, vapidAuthorization, isPushEndpoint } = await import("@/lib/webpush.server");
    const body = new TextEncoder().encode(JSON.stringify(msg));
    for (const s of subs) {
      try {
        if (!isPushEndpoint(s.endpoint)) throw new Error("not a known push service");
        const payload = await encryptPush(body, s.p256dh, s.auth);
        const res = await fetch(s.endpoint, {
          method: "POST",
          headers: {
            TTL: "86400",
            Urgency: "high",
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            Authorization: await vapidAuthorization(s.endpoint, k, SUBJECT, Math.floor(Date.now() / 1000)),
          },
          body: payload as BodyInit,
          signal: AbortSignal.timeout(10_000),
        });
        if (res.status === 404 || res.status === 410) {
          // The phone unsubscribed or the browser dropped it: forget it.
          await d.from("push_subscriptions").delete().eq("id", s.id);
          out.failed += 1;
          out.reasons.push("a phone's subscription has expired; turn notifications on again on that phone");
          continue;
        }
        if (!res.ok) throw new Error(`push service answered ${res.status}`);
        out.sent += 1;
        await d.from("push_subscriptions").update({ last_success_at: new Date().toISOString(), last_error: null, failures: 0 }).eq("id", s.id);
      } catch (e) {
        const reason = e instanceof Error ? e.message : "send failed";
        out.failed += 1;
        out.reasons.push(reason);
        await d.from("push_subscriptions").update({ last_error: reason.slice(0, 200), failures: (s.failures ?? 0) + 1 }).eq("id", s.id);
      }
    }
    if (out.failed > 0) await logPush(false, `${out.sent} sent, ${out.failed} failed: ${out.reasons.join("; ")}`);
  } catch (e) {
    out.reasons.push(e instanceof Error ? e.message : "push failed");
    await logPush(false, `push failed: ${e instanceof Error ? e.message : "error"}`);
  }
  return out;
}

/**
 * One notification per newly recorded LIVE Kraken fill (the caller only
 * calls this after the fill row was inserted, and the (venue, tradeId) unique
 * index lets one insert win, so a trade is never notified twice). A buy names
 * the stop-loss and take-profit its position will carry; a sell names why it
 * sold. Never throws.
 */
export async function notifyFillPush(userId: string, tempId: number, fill: FillPayload, hint: { exitReason?: ExitReason } = {}): Promise<void> {
  try {
    if (fill.mode !== "live" || fill.venue !== "kraken") return;
    const d = await db();
    const { count } = await d.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("user_id", userId);
    if (!count) return;
    const { canonicalPair } = await import("@/domain/kraken");
    const base = canonicalPair(fill.symbol)?.base ?? fill.symbol;
    const shown = base === "XBT" ? "BTC" : base;
    let stop: number | null = null;
    let target: number | null = null;
    let reason: ExitReason = hint.exitReason ?? null;
    if (fill.side === "buy") {
      const { data: prop } = await d.from("proposals").select("id").eq("user_id", userId).eq("venue_order_id", fill.orderId).maybeSingle();
      if (prop) {
        const { data: pos } = await d.from("positions").select("params,stop_price,target_price").eq("proposal_id", prop.id).maybeSingle();
        if (pos) {
          const { isRuleExitParams, ruleExitLevels } = await import("@/domain/exits");
          if (isRuleExitParams(pos.params)) {
            const levels = ruleExitLevels(fill.price, pos.params);
            stop = levels.stop > 0 ? levels.stop : null;
            target = levels.target;
          } else {
            stop = Number(pos.stop_price) || null;
            target = pos.target_price === null ? null : Number(pos.target_price);
          }
        }
      }
    } else if (!reason) {
      const { data: pos } = await d.from("positions").select("id").eq("user_id", userId).eq("protective_order_id", fill.orderId).maybeSingle();
      if (pos) reason = "stop-loss";
    }
    const msg = fillPushMessage({
      tempId, side: fill.side, size: fill.size, base: shown, price: fill.price, venueName: "Kraken", tradeId: fill.tradeId,
      stop, target, reason, realisedUsd: fill.realisedUsd ?? null,
    });
    await sendPushToUser(userId, msg);
  } catch (e) {
    await logPush(false, `fill notification failed: ${e instanceof Error ? e.message : "error"}`);
  }
}
