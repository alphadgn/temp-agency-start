import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * The Hedge Point: save, edit (immutable numbered versions), status and
 * backtest. Saving never arms anything and never grants live, leverage or
 * shorts: arming is Go paper / Go live; shorts need the Kalshi variant and
 * the Kalshi acknowledgments; there is no leverage setting.
 */

const variantVenue = z.object({ variant: z.enum(["full", "flow"]), venue: z.enum(["kraken", "kalshi"]) });

async function admin() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

/** Validates a full settings object for a variant and venue; server-set fields cannot be supplied. */
async function validate(base: Record<string, unknown>, edits: unknown, acknowledged: boolean, existingAck: string | null) {
  const { parseHedgeParams } = await import("@/domain/hedge-point");
  if (typeof edits !== "object" || edits === null || Array.isArray(edits)) return { ok: false as const, reason: "settings must be an object" };
  const e = { ...(edits as Record<string, unknown>) };
  for (const k of ["variant", "venue", "version", "shorts_acknowledged_at"]) {
    if (k in e) return { ok: false as const, reason: `${k}: set by the server, not editable` };
  }
  const merged: Record<string, unknown> = { ...base, ...e };
  merged["shorts_acknowledged_at"] = merged["direction"] === "long_short" ? (existingAck ?? (acknowledged ? new Date().toISOString() : null)) : null;
  return parseHedgeParams(merged);
}

export const saveHedgeStrategy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => variantVenue.extend({ params: z.unknown(), acknowledged: z.boolean().default(false) }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true; id: string } | { ok: false; reason: string }> => {
    const { hedgeDefaults, hedgeLabel, hedgeRules } = await import("@/domain/hedge-point");
    const defaults = hedgeDefaults(data.variant, data.venue) as unknown as Record<string, unknown>;
    const { variant: _v, venue: _ve, version: _ver, shorts_acknowledged_at: _a, ...editable } = defaults;
    void _v; void _ve; void _ver; void _a;
    const r = await validate({ ...editable, variant: data.variant, venue: data.venue, version: 1 }, data.params, data.acknowledged, null);
    if (!r.ok) return r;
    const p = r.params;
    const db = await admin();
    const { data: row, error } = await db
      .from("strategies")
      .insert({
        user_id: context.userId, name: hedgeLabel(p) + (p.venue === "kalshi" ? " (paper, Kalshi)" : ""), source: "house", kind: "hedge_point",
        raw_text: "Order flow and estimated dealer positioning.", params: { rules: hedgeRules(p), hedge: p } as never, armed: false, mode: "live",
      })
      .select("id")
      .single();
    if (error) return { ok: false, reason: error.message };
    const { error: vErr } = await db.from("strategy_versions").insert({ strategy_id: row.id, version: 1, user_id: context.userId, params: p as never });
    if (vErr) return { ok: false, reason: vErr.message };
    return { ok: true, id: row.id };
  });

export const setHedgeParams = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid(), params: z.unknown(), acknowledged: z.boolean().default(false) }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true; version: number } | { ok: false; reason: string }> => {
    const { readHedgeParams, hedgeRules } = await import("@/domain/hedge-point");
    const db = await admin();
    const { data: row } = await db.from("strategies").select("params,kind").eq("id", data.id).eq("user_id", context.userId).maybeSingle();
    if (!row) return { ok: false, reason: "That strategy is not yours or no longer exists." };
    if (row.kind !== "hedge_point") return { ok: false, reason: "That is not a Hedge Point strategy." };
    const current = readHedgeParams((row.params as { hedge?: unknown } | null)?.hedge);
    if (!current) return { ok: false, reason: "The stored settings no longer validate; save a new Hedge Point strategy." };
    const { variant: _v, venue: _ve, version: _ver, shorts_acknowledged_at: ack, ...base } = current;
    void _v; void _ve; void _ver;
    const r = await validate({ ...base, variant: current.variant, venue: current.venue, version: current.version + 1 }, data.params, data.acknowledged, ack);
    if (!r.ok) return r;
    const p = r.params;
    // The version row first: open positions keep their entry version's exit plan either way.
    const { error: vErr } = await db.from("strategy_versions").insert({ strategy_id: data.id, version: p.version, user_id: context.userId, params: p as never });
    if (vErr) return { ok: false, reason: vErr.message };
    const params = (row.params ?? {}) as Record<string, unknown>;
    const { error } = await db.from("strategies").update({ params: { ...params, rules: hedgeRules(p), hedge: p } as never }).eq("id", data.id).eq("user_id", context.userId);
    if (error) return { ok: false, reason: error.message };
    return { ok: true, version: p.version };
  });

export interface HedgeStatus {
  readonly dealer: readonly { currency: "BTC" | "ETH"; observedAt: string | null; ageSeconds: number | null; regime: string | null; callWall: number | null; putWall: number | null; zeroGamma: number | null; levels: readonly { price: number; kind: string }[]; method: Record<string, string | number | null> | null }[];
  readonly flow: readonly { pair: string; bars: number; since: string | null; latest: string | null; backfillDone: boolean }[];
  readonly lifecycle: readonly { strategyId: string; pair: string; mode: string; state: string; reason: string | null; updatedAt: string; setup: string | null }[];
  readonly versions: readonly { strategyId: string; version: number; createdAt: string }[];
}

export const readHedgeStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<HedgeStatus> => {
    const now = Date.now();
    // Market data (no personal fields) is server-read only; the holder's own lifecycle and versions are read as the holder (RLS).
    const market = await admin();
    const dealer = await Promise.all(
      (["BTC", "ETH"] as const).map(async (currency) => {
        const { data } = await market.from("dealer_gamma_snapshots").select("observed_at,total_gex,gross_gex,call_wall,put_wall,zero_gamma,levels,method").eq("currency", currency).order("observed_at", { ascending: false }).limit(1).maybeSingle();
        if (!data) return { currency, observedAt: null, ageSeconds: null, regime: null, callWall: null, putWall: null, zeroGamma: null, levels: [], method: null };
        const raw = (data.method ?? {}) as Record<string, unknown>;
        const method: Record<string, string | number | null> = {};
        for (const [k, v] of Object.entries(raw)) method[k] = typeof v === "number" || typeof v === "string" ? v : v === null ? null : JSON.stringify(v);
        return {
          currency, observedAt: data.observed_at, ageSeconds: Math.round((now - Date.parse(data.observed_at)) / 1000), regime: (method["regime"] as string | undefined) ?? null,
          callWall: data.call_wall === null ? null : Number(data.call_wall), putWall: data.put_wall === null ? null : Number(data.put_wall),
          zeroGamma: data.zero_gamma === null ? null : Number(data.zero_gamma), levels: (Array.isArray(data.levels) ? data.levels : []) as { price: number; kind: string }[], method,
        };
      }),
    );
    const { FLOW_PAIRS } = await import("@/lib/order-flow.server");
    const flow = await Promise.all(
      FLOW_PAIRS.map(async (pair) => {
        const [first, last, count] = await Promise.all([
          market.from("flow_bars").select("open_time").eq("pair", pair).order("open_time", { ascending: true }).limit(1).maybeSingle(),
          market.from("flow_bars").select("open_time").eq("pair", pair).order("open_time", { ascending: false }).limit(1).maybeSingle(),
          market.from("flow_bars").select("pair", { count: "exact", head: true }).eq("pair", pair),
        ]);
        return { pair, bars: count.count ?? 0, since: first.data?.open_time ?? null, latest: last.data?.open_time ?? null, backfillDone: false };
      }),
    );
    const [{ data: life }, { data: versions }] = await Promise.all([
      context.supabase.from("hedge_point_state").select("strategy_id,pair,mode,state,last_reason,updated_at,setup").order("pair"),
      context.supabase.from("strategy_versions").select("strategy_id,version,created_at").order("version", { ascending: false }).limit(50),
    ]);
    return {
      dealer,
      flow,
      lifecycle: (life ?? []).map((r) => ({ strategyId: r.strategy_id, pair: r.pair, mode: r.mode, state: r.state, reason: r.last_reason, updatedAt: r.updated_at, setup: r.setup === null ? null : JSON.stringify(r.setup) })),
      versions: (versions ?? []).map((v) => ({ strategyId: v.strategy_id, version: v.version, createdAt: v.created_at })),
    };
  });

export const readHedgeBacktest = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ variant: z.enum(["full", "flow"]) }).parse(d))
  .handler(async ({ data }) => {
    const { hedgeBacktestFor } = await import("@/lib/hedge-point-backtest.server");
    try {
      const r = await hedgeBacktestFor(data.variant);
      return { ok: true as const, ...r };
    } catch (e) {
      return { ok: false as const, reason: e instanceof Error ? e.message : "The backtest could not be computed." };
    }
  });
