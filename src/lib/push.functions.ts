import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";

/**
 * Phone notifications for the signed-in holder. Subscriptions are written
 * only here, with the service client, after the owner is known; the browser
 * can read its own rows and nothing else.
 */

const subscription = z.object({
  endpoint: z.string().url().max(2000),
  p256dh: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/),
  auth: z.string().regex(/^[A-Za-z0-9_-]{16,40}$/),
  userAgent: z.string().max(300).nullable().default(null),
});

export const getPushStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => z.object({ endpoint: z.string().max(2000).nullable() }).parse(d))
  .handler(async ({ data, context }): Promise<{ publicKey: string | null; subscribed: boolean; phones: number }> => {
    const { vapidPublicKey } = await import("@/lib/push.server");
    const { data: rows } = await context.supabase.from("push_subscriptions").select("endpoint").eq("user_id", context.userId);
    const list = rows ?? [];
    return {
      publicKey: await vapidPublicKey(),
      subscribed: data.endpoint !== null && list.some((r) => r.endpoint === data.endpoint),
      phones: list.length,
    };
  });

export const subscribePush = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => subscription.parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true } | { ok: false; reason: string }> => {
    const { isPushEndpoint } = await import("@/lib/webpush.server");
    if (!isPushEndpoint(data.endpoint)) return { ok: false, reason: "This browser's push service is not one the app sends to." };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("push_subscriptions").upsert(
      { user_id: context.userId, endpoint: data.endpoint, p256dh: data.p256dh, auth: data.auth, user_agent: data.userAgent, failures: 0, last_error: null },
      { onConflict: "endpoint" },
    );
    if (error) return { ok: false, reason: "The subscription could not be saved." };
    return { ok: true };
  });

export const unsubscribePush = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => z.object({ endpoint: z.string().max(2000) }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("push_subscriptions").delete().eq("user_id", context.userId).eq("endpoint", data.endpoint);
    return { ok: true };
  });

export const sendTestPush = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => z.object({ endpoint: z.string().max(2000).nullable() }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; detail: string }> => {
    const { sendPushToUser } = await import("@/lib/push.server");
    const r = await sendPushToUser(
      context.userId,
      { title: "Test notification", body: "TEMP Agency can reach this phone. Fills will arrive like this.", url: "/dashboard", tag: `test-${Date.now()}` },
      data.endpoint ? { endpoint: data.endpoint } : {},
    );
    if (r.sent > 0) return { ok: true, detail: `Sent to ${r.sent} phone${r.sent === 1 ? "" : "s"}. It can take a few seconds to arrive.` };
    return { ok: false, detail: `Not sent: ${r.reasons[0] ?? "no phone is subscribed"}.` };
  });
