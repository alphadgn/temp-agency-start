import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { filterVisibleNotifications, type Severity } from "@/domain/notifications";
import { canAccessDailyRiskReview } from "@/domain/admin";

export interface FeedItem {
  readonly id: string;
  readonly createdAt: string;
  readonly severity: Severity;
  readonly kind: string;
  readonly title: string;
  readonly body: string;
  readonly link: string | null;
}

/** The caller's unread notifications (newest 200) and whether the floating button is on. */
export const readNotifications = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ unread: FeedItem[]; showButton: boolean; canViewReview: boolean }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { prefsFor } = await import("@/lib/notify.server");
    const { staffRoleOf } = await import("@/lib/admin.server");
    const [{ data, error }, prefs, role] = await Promise.all([
      supabaseAdmin
        .from("notifications")
        .select("id,created_at,severity,kind,title,body,link")
        .eq("user_id", context.userId)
        .is("read_at", null)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(200),
      prefsFor(context.userId),
      staffRoleOf(context.supabase, context.userId),
    ]);
    if (error) throw new Error("Notifications could not be read.");
    const items = (data ?? []).map((r) => ({ id: r.id, createdAt: r.created_at, severity: r.severity as Severity, kind: r.kind, title: r.title, body: r.body, link: r.link }));
    return {
      showButton: prefs.showFloatingButton,
      canViewReview: canAccessDailyRiskReview(role),
      unread: filterVisibleNotifications(items, role),
    };
  });

/** Marks the caller's own notifications read (one, or every unread one). */
export const markNotificationsRead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ ids: z.array(z.string().uuid()).max(200).nullable() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let q = supabaseAdmin.from("notifications").update({ read_at: new Date().toISOString() }).eq("user_id", context.userId).is("read_at", null).is("deleted_at", null);
    if (data.ids) q = q.in("id", data.ids);
    const { error } = await q;
    if (error) throw new Error("Could not mark as read.");
    return { ok: true as const };
  });

/** Delete from the feed, preserving the dedupe/audit record and never touching a trade. */
export const deleteNotification = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("notifications")
      .update({ deleted_at: new Date().toISOString() })
      .eq("user_id", context.userId).eq("id", data.id).is("deleted_at", null);
    if (error) throw new Error("The notification could not be deleted.");
    return { ok: true as const };
  });

export const readNotificationPrefs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { prefsFor } = await import("@/lib/notify.server");
    return prefsFor(context.userId);
  });

export const saveNotificationPrefs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ proposalsEmail: z.boolean(), proposalsPush: z.boolean(), showFloatingButton: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("notification_prefs").upsert(
      { user_id: context.userId, proposals_email: data.proposalsEmail, proposals_push: data.proposalsPush, show_floating_button: data.showFloatingButton, updated_at: new Date().toISOString() },
      { onConflict: "user_id" },
    );
    if (error) throw new Error("The setting could not be saved.");
    return { ok: true as const };
  });
