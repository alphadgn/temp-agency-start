import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { StaffRole } from "@/domain/admin";
import { isFlagStatus, type FlagStatus } from "@/domain/flag-log";

/**
 * The staff console. Every function re-checks the caller's role on the server
 * (has_role as the caller, plus the founder's verified wallet). A caller with
 * no role gets "Not found", the same answer as a page that does not exist.
 * Nothing here places, approves or cancels a trade, edits a strategy or moves
 * funds, and no key, secret or full email is ever returned.
 */

type Ctx = { supabase: never; userId: string };

async function requireStaff(context: { supabase: unknown; userId: string }, controls = false): Promise<StaffRole> {
  const { staffRoleOf } = await import("@/lib/admin.server");
  const { canReadConsole, canUseControls } = await import("@/domain/admin");
  const role = await staffRoleOf(context.supabase as never, context.userId);
  if (!canReadConsole(role)) throw new Error("Not found");
  if (controls && !canUseControls(role)) throw new Error("Not found");
  return role!;
}

async function db() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin as unknown as {
    from: (t: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
}

const startOfDayIso = () => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString();
};

/** Only a boolean and the role name reach the browser. */
export const getStaffStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ isStaff: boolean; role: StaffRole | null }> => {
    const { staffRoleOf } = await import("@/lib/admin.server");
    const role = await staffRoleOf(context.supabase as never, context.userId);
    return { isStaff: role !== null, role };
  });

export interface AdminOverview {
  accounts: number;
  linkedWallets: number;
  holdersWithTemps: number;
  tempsOnShift: number;
  desksRunning: number;
  liveEnabled: number;
  automatic: number;
  proposalsToday: Record<string, number>;
  fillsToday: { venue: string; count: number; volumeUsd: number }[];
  helpDeskToday: number;
  riskReviewsToday: number;
  aiErrorsToday: number;
  killSwitch: { active: boolean; reason: string; updatedAt: string | null };
}

export const adminOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminOverview> => {
    await requireStaff(context);
    const d = await db();
    const today = startOfDayIso();
    const count = async (q: any) => (await q).count ?? 0; // eslint-disable-line @typescript-eslint/no-explicit-any
    const head = { count: "exact", head: true } as const;
    const [accounts, linkedWallets, tempsOnShift, desksRunning, liveEnabled, automatic, riskReviewsToday] = await Promise.all([
      count(d.from("profiles").select("id", head)),
      count(d.from("wallet_links").select("user_id", head)),
      count(d.from("assignments").select("id", head).eq("active", true)),
      count(d.from("automation_settings").select("user_id", head).eq("enabled", true)),
      count(d.from("profiles").select("id", head).eq("live_enabled", true)),
      count(d.from("profiles").select("id", head).eq("automatic", true)),
      count(d.from("risk_reviews").select("id", head).gte("created_at", today)),
    ]);
    const [{ data: holders }, { data: props }, { data: fills }, { data: sys }, { data: ks }] = await Promise.all([
      d.from("assignments").select("user_id").limit(10000),
      d.from("proposals").select("state").gte("created_at", today).limit(10000),
      d.from("employment_events").select("payload").eq("type", "fill").gte("at", today).limit(10000),
      d.from("system_events").select("source,ok").gte("at", today).in("source", ["help_desk", "ai_gateway"]).limit(10000),
      d.from("app_controls").select("active,reason,updated_at").eq("key", "live_kill_switch").maybeSingle(),
    ]);
    const proposalsToday: Record<string, number> = {};
    for (const p of props ?? []) proposalsToday[p.state] = (proposalsToday[p.state] ?? 0) + 1;
    const byVenue = new Map<string, { count: number; volumeUsd: number }>();
    for (const f of fills ?? []) {
      const p = f.payload as { venue?: string; mode?: string; notionalUsd?: number };
      const key = `${p.venue ?? "unknown"}${p.mode === "paper" ? " (paper)" : ""}`;
      const cur = byVenue.get(key) ?? { count: 0, volumeUsd: 0 };
      cur.count += 1;
      cur.volumeUsd += Number(p.notionalUsd ?? 0);
      byVenue.set(key, cur);
    }
    return {
      accounts,
      linkedWallets,
      holdersWithTemps: new Set((holders ?? []).map((h: { user_id: string }) => h.user_id)).size,
      tempsOnShift,
      desksRunning,
      liveEnabled,
      automatic,
      proposalsToday,
      fillsToday: [...byVenue].map(([venue, v]) => ({ venue, count: v.count, volumeUsd: Math.round(v.volumeUsd * 100) / 100 })),
      helpDeskToday: (sys ?? []).filter((s: { source: string }) => s.source === "help_desk").length,
      riskReviewsToday,
      aiErrorsToday: (sys ?? []).filter((s: { source: string; ok: boolean }) => s.source === "ai_gateway" && !s.ok).length,
      killSwitch: { active: ks?.active === true, reason: ks?.reason ?? "", updatedAt: ks?.updated_at ?? null },
    };
  });

export interface AdminUserRow {
  id: string;
  wallet: string | null;
  walletShort: string | null;
  email: string;
  tempsHeld: number | null;
  tempsSource: string;
  tradingState: string;
  liveEnabled: boolean;
  automatic: boolean;
  market: string;
  venues: { polymarket: boolean; kraken: boolean; robinhood: boolean };
  lastActivity: string | null;
}

export const adminUsers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ q: z.string().max(100).default("") }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<AdminUserRow[]> => {
    await requireStaff(context);
    const d = await db();
    const q = data.q.trim().toLowerCase();
    let ids: string[] | null = null;
    if (q) {
      const { data: w } = await d.from("wallet_links").select("user_id").ilike("address", `%${q}%`).limit(50);
      const found: string[] = (w ?? []).map((r: { user_id: string }) => r.user_id);
      ids = found;
      if (/^[0-9a-f-]{8,36}$/.test(q)) {
        const { data: p } = await d.from("profiles").select("id").limit(1000);
        found.push(...(p ?? []).map((r: { id: string }) => r.id).filter((id: string) => id.startsWith(q)));
      }
      if (found.length === 0) return [];
    }
    let pq = d
      .from("profiles")
      .select("id,email,approval_email,trading_state,live_enabled,automatic,created_at")
      .order("created_at", { ascending: false })
      .limit(50);
    if (ids) pq = pq.in("id", [...new Set(ids)]);
    const { data: profiles } = await pq;
    const userIds = (profiles ?? []).map((p: { id: string }) => p.id);
    if (userIds.length === 0) return [];
    const [{ data: wallets }, { data: autos }, { data: tc }, { data: kc }, { data: rc }, { data: ev }] = await Promise.all([
      d.from("wallet_links").select("user_id,address").in("user_id", userIds),
      d.from("automation_settings").select("user_id,venue").in("user_id", userIds),
      d.from("trading_credentials").select("user_id").in("user_id", userIds),
      d.from("kraken_credentials").select("user_id").in("user_id", userIds),
      d.from("robinhood_credentials").select("user_id").in("user_id", userIds),
      d.from("employment_events").select("user_id,at").in("user_id", userIds).order("at", { ascending: false }).limit(2000),
    ]);
    const { holderTempCount } = await import("@/lib/holder-count.server");
    const { maskEmail, shortWallet } = await import("@/domain/admin");
    const has = (rows: { user_id: string }[] | null, id: string) => (rows ?? []).some((r) => r.user_id === id);
    return Promise.all(
      (profiles ?? []).map(async (p: any): Promise<AdminUserRow> => { // eslint-disable-line @typescript-eslint/no-explicit-any
        const wallet = (wallets ?? []).find((w: { user_id: string }) => w.user_id === p.id)?.address ?? null;
        const count = await holderTempCount(d as never, p.id).catch(() => null);
        return {
          id: p.id,
          wallet,
          walletShort: wallet ? shortWallet(wallet) : null,
          email: maskEmail(p.approval_email || p.email),
          tempsHeld: count && !count.unreadable ? count.held : null,
          tempsSource: count ? count.source : "unavailable",
          tradingState: p.trading_state,
          liveEnabled: p.live_enabled === true,
          automatic: p.automatic === true,
          market: (autos ?? []).find((a: { user_id: string }) => a.user_id === p.id)?.venue ?? "not set",
          venues: { polymarket: has(tc, p.id), kraken: has(kc, p.id), robinhood: has(rc, p.id) },
          lastActivity: (ev ?? []).find((e: { user_id: string }) => e.user_id === p.id)?.at ?? null,
        };
      }),
    );
  });

export interface AdminUserDetail {
  id: string;
  assignments: { tempId: number; job: string; venue: string; active: boolean; createdAt: string }[];
  proposals: { id: string; tempId: number; venue: string; mode: string; state: string; pair: string | null; question: string; limitCents: number; size: number; error: string | null; createdAt: string }[];
  fills: { at: string; tempId: number; venue: string; mode: string; side: string; symbol: string; size: number; notionalUsd: number }[];
  deskRuns: { at: string; tempId: number; note: string }[];
}

export const adminUserDetail = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ userId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<AdminUserDetail> => {
    await requireStaff(context);
    const { audit } = await import("@/lib/admin.server");
    await audit(context.userId, "view_user_detail", data.userId, null);
    const d = await db();
    const [{ data: a }, { data: p }, { data: f }, { data: r }] = await Promise.all([
      d.from("assignments").select("temp_id,job,venue,active,created_at").eq("user_id", data.userId).order("created_at", { ascending: false }).limit(50),
      d.from("proposals").select("id,temp_id,venue,mode,state,pair,question,limit_cents,size,error,created_at").eq("user_id", data.userId).order("created_at", { ascending: false }).limit(30),
      d.from("employment_events").select("at,temp_id,payload").eq("user_id", data.userId).eq("type", "fill").order("at", { ascending: false }).limit(30),
      d.from("employment_events").select("at,temp_id,payload").eq("user_id", data.userId).eq("type", "desk_run").order("at", { ascending: false }).limit(30),
    ]);
    return {
      id: data.userId,
      assignments: (a ?? []).map((x: any) => ({ tempId: x.temp_id, job: x.job, venue: x.venue, active: x.active, createdAt: x.created_at })), // eslint-disable-line @typescript-eslint/no-explicit-any
      proposals: (p ?? []).map((x: any) => ({ id: x.id, tempId: x.temp_id, venue: x.venue, mode: x.mode, state: x.state, pair: x.pair, question: x.question, limitCents: x.limit_cents, size: Number(x.size), error: x.error, createdAt: x.created_at })), // eslint-disable-line @typescript-eslint/no-explicit-any
      fills: (f ?? []).map((x: any) => ({ at: x.at, tempId: x.temp_id, venue: x.payload?.venue ?? "", mode: x.payload?.mode ?? "", side: x.payload?.side ?? "", symbol: x.payload?.symbol ?? "", size: Number(x.payload?.size ?? 0), notionalUsd: Number(x.payload?.notionalUsd ?? 0) })), // eslint-disable-line @typescript-eslint/no-explicit-any
      deskRuns: (r ?? []).map((x: any) => ({ at: x.at, tempId: x.temp_id, note: String(x.payload?.note ?? x.payload?.detail ?? x.payload?.plan?.action ?? "run") })), // eslint-disable-line @typescript-eslint/no-explicit-any
    };
  });

export interface AdminHealth {
  sources: { source: string; lastAt: string | null; lastOk: boolean | null; lastDetail: string; failures24h: number; total24h: number }[];
  recentErrors: { source: string; at: string; detail: string }[];
  venues: { venue: string; failed24h: number; lockouts24h: number; total24h: number }[];
  sender: { keyConfigured: boolean; fromDomain: string | null } | null;
}

export const adminHealth = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminHealth> => {
    await requireStaff(context);
    const d = await db();
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const [{ data: ev }, { data: props }] = await Promise.all([
      d.from("system_events").select("source,ok,detail,at").gte("at", since).order("at", { ascending: false }).limit(5000),
      d.from("proposals").select("venue,state,error").eq("mode", "live").gte("created_at", since).limit(5000),
    ]);
    const bySource = new Map<string, AdminHealth["sources"][number]>();
    for (const s of ["cron:run-desks", "cron:reconcile-orders", "kraken_public", "holder_read", "ai_gateway", "help_desk"]) {
      bySource.set(s, { source: s, lastAt: null, lastOk: null, lastDetail: "", failures24h: 0, total24h: 0 });
    }
    for (const e of ev ?? []) {
      const cur = bySource.get(e.source) ?? { source: e.source, lastAt: null, lastOk: null, lastDetail: "", failures24h: 0, total24h: 0 };
      if (cur.lastAt === null) Object.assign(cur, { lastAt: e.at, lastOk: e.ok, lastDetail: e.detail });
      cur.total24h += 1;
      if (!e.ok) cur.failures24h += 1;
      bySource.set(e.source, cur);
    }
    const venues = new Map<string, AdminHealth["venues"][number]>();
    for (const p of props ?? []) {
      const cur = venues.get(p.venue) ?? { venue: p.venue, failed24h: 0, lockouts24h: 0, total24h: 0 };
      cur.total24h += 1;
      if (p.state === "failed" || p.state === "unknown") cur.failed24h += 1;
      if (/lockout|rate limit|EAPI:Rate/i.test(p.error ?? "")) cur.lockouts24h += 1;
      venues.set(p.venue, cur);
    }
    return {
      sources: [...bySource.values()],
      recentErrors: (ev ?? []).filter((e: { ok: boolean }) => !e.ok).slice(0, 30).map((e: { source: string; at: string; detail: string }) => ({ source: e.source, at: e.at, detail: e.detail })),
      venues: [...venues.values()],
      sender: (await requireStaff(context)) === "super_admin" ? (await import("@/lib/mail.server")).senderStatus() : null,
    };
  });

export const sendFounderTestEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireStaff(context, true);
    const { FOUNDER_WALLET } = await import("@/domain/admin");
    const d = await db();
    const { data: founder } = await d.from("wallet_links").select("user_id").eq("address", FOUNDER_WALLET).maybeSingle();
    if (!founder) throw new Error("Founder account not found.");
    const { data: profile } = await d.from("profiles").select("approval_email").eq("id", founder.user_id).maybeSingle();
    if (!profile?.approval_email) throw new Error("Founder notification email is not set.");
    const { sendMail, claimTestEmail } = await import("@/lib/mail.server");
    await claimTestEmail(founder.user_id);
    return { id: await sendMail({ to: profile.approval_email, kind: "test", subject: "TEMP Agency test email", text: "This is a test email from TEMP Agency.", html: "<p>This is a test email from TEMP Agency.</p>" }) };
  });

export const adminAuditLog = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ actor: string; action: string; target: string | null; reason: string | null; at: string }[]> => {
    const role = await requireStaff(context);
    if (role === "support") throw new Error("Not found");
    // Read as the caller: the admin_audit policy decides what staff may see.
    const { data, error } = await (context.supabase as never as { from: (t: string) => any }) // eslint-disable-line @typescript-eslint/no-explicit-any
      .from("admin_audit")
      .select("actor,action,target,reason,at")
      .order("at", { ascending: false })
      .limit(200);
    if (error) throw new Error("The audit log could not be read.");
    return data ?? [];
  });

const reason = z.string().trim().min(3).max(300);

export const setKillSwitch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ active: z.boolean(), reason, confirmed: z.literal(true) }).parse(d))
  .handler(async ({ data, context }): Promise<{ active: boolean }> => {
    await requireStaff(context, true);
    const d = await db();
    const { error } = await d
      .from("app_controls")
      .upsert({ key: "live_kill_switch", active: data.active, reason: data.active ? data.reason : "", set_by: context.userId, updated_at: new Date().toISOString() }, { onConflict: "key" });
    if (error) throw new Error("The switch could not be changed.");
    const { audit } = await import("@/lib/admin.server");
    await audit(context.userId, data.active ? "kill_switch_on" : "kill_switch_off", "app", data.reason);
    return { active: data.active };
  });

export const pauseUserDesk = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ userId: z.string().uuid(), reason, confirmed: z.literal(true) }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; detail: string }> => {
    await requireStaff(context, true);
    const { applyTradingState } = await import("@/lib/trading-state.server");
    await applyTradingState(data.userId, "paused");
    const d = await db();
    // The holder is told on their own record, and by email when notices are on.
    const now = Date.now();
    await d.from("employment_events").insert({
      user_id: data.userId,
      temp_id: 0,
      at: new Date(now).toISOString(),
      type: "desk_run",
      payload: { id: `ev-${now.toString(36)}`, at: now, tempId: 0, type: "desk_run", note: `Your desk was paused by TEMP Agency staff: ${data.reason}` },
    });
    try {
      const { data: prof } = await d.from("profiles").select("approval_email").eq("id", data.userId).maybeSingle();
      if (prof?.approval_email) {
        const { sendMail } = await import("@/lib/mail.server");
        const text = `TEMP Agency staff paused your desk. Reason: ${data.reason}\n\nNo new proposals or orders will be made until you resume trading. Nothing was sold, withdrawn or transferred.`;
        await sendMail({ to: prof.approval_email, kind: "paused_desk", subject: "Your TEMP Agency desk was paused", text, html: `<p>${text.replace(/[<>&]/g, "").replace(/\n/g, "<br/>")}</p>` });
      }
    } catch {
      /* the in-app notice stands */
    }
    const { audit } = await import("@/lib/admin.server");
    await audit(context.userId, "pause_user_desk", data.userId, data.reason);
    return { ok: true, detail: "The desk is paused and the holder was notified." };
  });

const roleInput = z.object({
  wallet: z.string().trim().regex(/^0x[0-9a-fA-F]{40}$/),
  role: z.string(),
  reason,
  confirmed: z.literal(true),
});

async function userForWallet(wallet: string): Promise<string | null> {
  const d = await db();
  const { data } = await d.from("wallet_links").select("user_id").eq("address", wallet.toLowerCase()).maybeSingle();
  return data?.user_id ?? null;
}

const shortAddr = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;

export const grantStaffRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => roleInput.parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; detail: string }> => {
    await requireStaff(context, true);
    const { grantOutcome, isFounderWallet, grantProblem } = await import("@/domain/admin");
    const early = grantProblem(data.role) || isFounderWallet([data.wallet]);
    const target = early ? null : await userForWallet(data.wallet);
    const d = await db();
    let alreadyHas = false;
    if (target) {
      const { data: rows, error } = await d.from("user_roles").select("id").eq("user_id", target).eq("role", data.role).limit(1);
      if (error) throw new Error("The current roles could not be read.");
      alreadyHas = (rows ?? []).length > 0;
    }
    const refused = grantOutcome({ wallet: data.wallet, role: data.role, hasAccount: target !== null, alreadyHas });
    if (refused) return refused;
    const { error } = await d
      .from("user_roles")
      .insert({ user_id: target, role: data.role, granted_by: context.userId, granted_at: new Date().toISOString() });
    if (error) {
      if ((error as { code?: string }).code === "23505") return { ok: false, detail: `That wallet already has ${data.role}.` };
      throw new Error("The role could not be granted.");
    }
    const { audit } = await import("@/lib/admin.server");
    await audit(context.userId, `grant_${data.role}`, target, data.reason);
    return { ok: true, detail: `Granted ${data.role} to ${shortAddr(data.wallet)}.` };
  });

export const revokeStaffRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => roleInput.parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; detail: string }> => {
    await requireStaff(context, true);
    const { revokeProblem, isFounderWallet } = await import("@/domain/admin");
    if (isFounderWallet([data.wallet])) return { ok: false, detail: "That's the founder's wallet. Its roles cannot be changed here." };
    const problem = revokeProblem({ role: data.role, targetWallets: [data.wallet] });
    if (problem) return { ok: false, detail: problem };
    const target = await userForWallet(data.wallet);
    if (!target) return { ok: false, detail: "No account has verified that wallet." };
    const d = await db();
    const { data: gone, error } = await d.from("user_roles").delete().eq("user_id", target).eq("role", data.role).select("id");
    if (error) throw new Error("The role could not be revoked.");
    if ((gone ?? []).length === 0) return { ok: false, detail: `That wallet does not have ${data.role}.` };
    const { audit } = await import("@/lib/admin.server");
    await audit(context.userId, `revoke_${data.role}`, target, data.reason);
    return { ok: true, detail: `Revoked ${data.role} from ${shortAddr(data.wallet)}.` };
  });

export type StaffRow = {
  wallet: string | null;
  role: string;
  founder: boolean;
  grantedBy: string | null;
  grantedAt: string | null;
};

/** Current staff for the Controls tab. super_admin only. Wallets only, never emails. */
export const listStaff = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<StaffRow[]> => {
    await requireStaff(context, true);
    const { FOUNDER_WALLET } = await import("@/domain/admin");
    const d = await db();
    const { data: roles, error } = await d
      .from("user_roles")
      .select("user_id, role, granted_by, granted_at")
      .in("role", ["super_admin", "admin", "support"])
      .order("granted_at", { ascending: true });
    if (error) throw new Error("Staff could not be read.");
    const ids = [...new Set((roles ?? []).flatMap((r: { user_id: string; granted_by: string | null }) => [r.user_id, r.granted_by].filter(Boolean)))];
    const { data: links } = ids.length ? await d.from("wallet_links").select("user_id, address").in("user_id", ids) : { data: [] };
    const walletOf = new Map<string, string>((links ?? []).map((l: { user_id: string; address: string }) => [l.user_id, l.address]));
    const founderIds = new Set((links ?? []).filter((l: { address: string }) => l.address.toLowerCase() === FOUNDER_WALLET).map((l: { user_id: string }) => l.user_id));
    const rows: StaffRow[] = (roles ?? []).map((r: { user_id: string; role: string; granted_by: string | null; granted_at: string | null }) => {
      const by = r.granted_by ? walletOf.get(r.granted_by) ?? r.granted_by.slice(0, 8) : null;
      return { wallet: walletOf.get(r.user_id) ?? null, role: r.role, founder: founderIds.has(r.user_id), grantedBy: by, grantedAt: r.granted_at };
    });
    if (!rows.some((r) => r.founder && r.role === "super_admin")) {
      rows.unshift({ wallet: FOUNDER_WALLET, role: "super_admin", founder: true, grantedBy: null, grantedAt: null });
    }
    return rows;
  });

export type { Ctx };

/** Every holder's latest Category health reports (staff only; strategy names and numbers, no keys). */
export const adminCategoryHealth = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireStaff(context);
    const { latestHealth } = await import("@/lib/category-health.server");
    return latestHealth(null, null);
  });

/** Staff: run the Category health review now (read-only; places and changes nothing). */
export const adminRunCategoryHealth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireStaff(context);
    const { runCategoryHealth } = await import("@/lib/category-health.server");
    return runCategoryHealth(Date.now());
  });

/** 72h benchmark improvement checker: super_admin only, computed from stored reviews and closed positions. */
export const admin72hBenchmark = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const role = await requireStaff(context);
    if (role !== "super_admin") throw new Error("Not found");
    const { buildEpochs, EPOCH_MS } = await import("@/domain/benchmark-72h");
    const { inspectReview } = await import("@/domain/review-qc");
    const { reviewSchema } = await import("@/domain/risk-review");
    const d = await db();
    const now = Date.now();
    const since = new Date(now - 10 * EPOCH_MS).toISOString();
    const page = async (table: string, cols: string, col: string) => {
      const out: any[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
      for (let from = 0; ; from += 1000) {
        const { data, error } = await d.from(table).select(cols).gte(col, since).order(col).range(from, from + 999);
        if (error) throw new Error(`${table} could not be read`);
        out.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      return out;
    };
    const reviews = (await page("risk_reviews", "created_at,review,input_summary", "created_at")).map((r) => {
      const p = reviewSchema.safeParse(r.review);
      const q = inspectReview(p.success ? p.data : null, r.input_summary);
      return { at: r.created_at as string, passed: q.verdict === "PASSED" || q.verdict === "PASSED WITH CAUTION", score: q.score };
    });
    const trades = (await page("positions", "closed_at,realised_usd,entry_price,opened_qty,status", "closed_at"))
      .filter((p) => p.closed_at)
      .map((p) => ({ at: p.closed_at as string, realisedUsd: Number(p.realised_usd ?? 0), costUsd: p.entry_price && p.opened_qty ? Number(p.entry_price) * Number(p.opened_qty) : null }));
    return buildEpochs(reviews, trades, now);
  });

/** Staff only. Flag notes never leave this console. A flag does not pause a strategy. */
export const adminFlagLog = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireStaff(context);
    const { listSeniorFlags } = await import("@/lib/flag-log.server");
    return listSeniorFlags();
  });

export const adminAdvanceFlag = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => {
    const parsed = z.object({ id: z.string().uuid(), to: z.string() }).parse(d);
    if (!isFlagStatus(parsed.to)) throw new Error("Not found");
    return { id: parsed.id, to: parsed.to as FlagStatus };
  })
  .handler(async ({ data, context }) => {
    await requireStaff(context, true);
    const { advanceSeniorFlag } = await import("@/lib/flag-log.server");
    return advanceSeniorFlag(data.id, data.to);
  });

/** Promotion benchmark graph. super_admin only. Reads stored month counts and places nothing. */
export const adminPromotionBenchmark = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const role = await requireStaff(context);
    if (role !== "super_admin") throw new Error("Not found");
    const { buildPromotionBenchmark } = await import("@/domain/promotion-benchmark");
    const d = await db();
    const rows: { period_start: string; positive_count: unknown; negative_count: unknown }[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await d.from("promotion_benchmark_months").select("period_start,positive_count,negative_count").order("period_start").range(from, from + 999);
      if (error) throw new Error("promotion benchmark could not be read");
      rows.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    return buildPromotionBenchmark(
      rows.map((row) => ({ periodStart: String(row.period_start), positive: row.positive_count, negative: row.negative_count })),
      Date.now(),
    );
  });
