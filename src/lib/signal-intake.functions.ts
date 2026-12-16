import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Admin controls for the OptiTrade AI / TradingView alert intake. Admin and
 * super_admin only, re-checked in every function. Nothing here places,
 * proposes or approves an order, and a full webhook address is returned only
 * once, by the call that creates it.
 */

export interface SignalSourceRow { readonly id: string; readonly name: string; readonly enabled: boolean }
export interface SignalKeyInfo {
  readonly id: string;
  readonly hint: string;
  readonly sourceId: string | null;
  readonly createdAt: string;
  readonly revokedAt: string | null;
  readonly lastUsedAt: string | null;
}
export interface SignalAdminEvent {
  readonly id: string;
  readonly receivedAt: string;
  readonly sourceId: string | null;
  readonly keyHint: string | null;
  readonly status: string;
  readonly reason: string;
  readonly contentType: string | null;
  readonly bodyBytes: number;
  readonly rawBody: string | null;
  readonly symbol: string | null;
  readonly timeframe: string | null;
  readonly direction: string | null;
  readonly eventType: string | null;
  readonly exchange: string | null;
  readonly signalAt: string | null;
  readonly details: string | null;
}
export interface SignalAdminData {
  readonly sources: SignalSourceRow[];
  readonly keys: SignalKeyInfo[];
  readonly counts: { total: number; accepted: number; rejected: number; quarantined: number; duplicate: number };
  readonly lastReceivedAt: string | null;
  readonly lastProblem: { at: string; reason: string } | null;
  readonly events: SignalAdminEvent[];
}

async function requireAdmin(context: { supabase: unknown; userId: string }) {
  const { requireAdminRole } = await import("@/lib/admin.server");
  await requireAdminRole(context.supabase as never, context.userId);
}

export const readSignalIntakeAdmin = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SignalAdminData> => {
    await requireAdmin(context);
    const { signalIntakeDb } = await import("@/lib/signal-intake.server");
    const { signalDetailsText } = await import("@/domain/signal-parse");
    const db = await signalIntakeDb();
    const count = async (status: string | null) => {
      let q = db.from("signal_events").select("id", { count: "exact", head: true });
      if (status !== null) q = q.eq("status", status);
      const { count: n, error } = await q;
      if (error || typeof n !== "number") throw new Error("The alert log could not be read.");
      return n;
    };
    const [sources, keys, events, problem, total, accepted, rejected, quarantined, duplicate] = await Promise.all([
      db.from("signal_sources").select("id,name,enabled").order("sort_order"),
      db.from("signal_webhook_keys").select("id,key_hint,source_id,created_at,revoked_at,last_used_at").order("created_at", { ascending: false }),
      db.from("signal_events").select("id,received_at,source_id,key_id,status,reason,content_type,body_bytes,raw_body,symbol,exchange,timeframe,direction,event_type,signal_at,fields").order("received_at", { ascending: false }).limit(50),
      db.from("signal_events").select("received_at,reason").eq("status", "rejected").order("received_at", { ascending: false }).limit(1),
      count(null), count("accepted"), count("rejected"), count("quarantined"), count("duplicate"),
    ]);
    if (sources.error || keys.error || events.error || problem.error) throw new Error("The alert log could not be read.");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const keyRows = (keys.data ?? []) as any[];
    const hints = new Map<string, string>(keyRows.map((k) => [k.id, k.key_hint]));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const eventRows = (events.data ?? []) as any[];
    const lastVerified = eventRows.find((e) => e.key_id !== null);
    const firstProblem = (problem.data ?? [])[0] as { received_at: string; reason: string } | undefined;
    return {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      sources: ((sources.data ?? []) as any[]).map((s) => ({ id: s.id, name: s.name, enabled: s.enabled === true })),
      keys: keyRows.map((k) => ({ id: k.id, hint: k.key_hint, sourceId: k.source_id, createdAt: k.created_at, revokedAt: k.revoked_at, lastUsedAt: k.last_used_at })),
      counts: { total, accepted, rejected, quarantined, duplicate },
      lastReceivedAt: lastVerified ? lastVerified.received_at : null,
      lastProblem: firstProblem ? { at: firstProblem.received_at, reason: firstProblem.reason } : null,
      events: eventRows.map((e) => ({
        id: e.id, receivedAt: e.received_at, sourceId: e.source_id, keyHint: e.key_id ? hints.get(e.key_id) ?? null : null,
        status: e.status, reason: e.reason, contentType: e.content_type, bodyBytes: e.body_bytes, rawBody: e.raw_body,
        symbol: e.symbol, timeframe: e.timeframe, direction: e.direction, eventType: e.event_type,
        exchange: e.exchange, signalAt: e.signal_at, details: signalDetailsText(e.fields),
      })),
    };
  });

/** Returns the full address once. Only its hash is stored, so it can never be shown again. */
export const createSignalKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ sourceId: z.string().min(1).max(60).nullable() }).parse(d))
  .handler(async ({ data, context }): Promise<{ url: string; hint: string }> => {
    await requireAdmin(context);
    const { newSignalKey, sha256Hex, signalWebhookUrl } = await import("@/domain/signal-intake");
    const { signalIntakeDb } = await import("@/lib/signal-intake.server");
    const { audit } = await import("@/lib/admin.server");
    const db = await signalIntakeDb();
    if (data.sourceId !== null) {
      const { data: source, error } = await db.from("signal_sources").select("id").eq("id", data.sourceId).maybeSingle();
      if (error || !source) throw new Error("That strategy is not listed.");
    }
    const key = newSignalKey();
    const hint = key.slice(-4);
    const { error } = await db.from("signal_webhook_keys").insert({ key_hash: await sha256Hex(key), key_hint: hint, source_id: data.sourceId, created_by: context.userId });
    if (error) throw new Error("The address could not be created.");
    await audit(context.userId, "signal_key_created", data.sourceId, `ending ${hint}`);
    return { url: signalWebhookUrl(key), hint };
  });

export const revokeSignalKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ revoked: boolean }> => {
    await requireAdmin(context);
    const { signalIntakeDb } = await import("@/lib/signal-intake.server");
    const { audit } = await import("@/lib/admin.server");
    const db = await signalIntakeDb();
    const { data: rows, error } = await db.from("signal_webhook_keys")
      .update({ revoked_at: new Date().toISOString(), revoked_by: context.userId }).eq("id", data.id).is("revoked_at", null).select("id");
    if (error) throw new Error("The address could not be revoked.");
    const revoked = (rows ?? []).length > 0;
    if (revoked) await audit(context.userId, "signal_key_revoked", data.id, null);
    return { revoked };
  });

export const setSignalSourceEnabled = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().min(1).max(60), enabled: z.boolean() }).parse(d))
  .handler(async ({ data, context }): Promise<{ enabled: boolean }> => {
    await requireAdmin(context);
    const { signalIntakeDb } = await import("@/lib/signal-intake.server");
    const { audit } = await import("@/lib/admin.server");
    const db = await signalIntakeDb();
    const { data: rows, error } = await db.from("signal_sources")
      .update({ enabled: data.enabled, updated_by: context.userId, updated_at: new Date().toISOString() }).eq("id", data.id).select("id");
    if (error || (rows ?? []).length === 0) throw new Error("That strategy could not be changed.");
    await audit(context.userId, data.enabled ? "signal_source_enabled" : "signal_source_disabled", data.id, null);
    return { enabled: data.enabled };
  });
