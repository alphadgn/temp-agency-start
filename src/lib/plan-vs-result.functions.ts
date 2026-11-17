import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";

export interface PlanVsResultRow {
  readonly id: string;
  readonly tempId: number;
  readonly pair: string;
  readonly venue: string;
  readonly mode: string;
  readonly status: string;
  readonly side: "long" | "short";
  readonly entry: number | null;
  readonly openedAt: string | null;
  readonly stop: number | null;
  readonly target: number | null;
  readonly stopHitAt: string | null;
  readonly targetHitAt: string | null;
  readonly exitAt: string | null;
  readonly exitPrice: number | null;
  readonly verdict: string;
  readonly followed: boolean | null;
  readonly reason: string | null;
  readonly slippagePct: number | null;
  readonly candleMinutes: number | null;
}

/** Every live and paper trade of the holder (RLS), with its plan and what happened. */
export const planVsResult = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => z.object({ summary: z.boolean().default(false) }).parse(d ?? {}))
  .handler(async ({ context, data }): Promise<PlanVsResultRow[]> => {
    const { firstCrossings, planVerdict } = await import("@/domain/plan-vs-result");
    const { canonicalPair } = await import("@/domain/kraken");
    const { data: rows, error } = await context.supabase
      .from("positions")
      .select("*")
      .in("status", ["open", "closed"])
      .not("opened_at", "is", null)
      .order("opened_at", { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    let positions = rows ?? [];
    if (data.summary) {
      const { latestTradePerAgent } = await import("@/domain/agent-trade-summary");
      const { fetchAllPages } = await import("@/lib/paged");
      const complete = await fetchAllPages<(typeof positions)[number]>((a, b) => context.supabase.from("positions").select("*").eq("user_id", context.userId).in("status", ["open", "closed"]).not("opened_at", "is", null).order("opened_at", { ascending: false }).order("id").range(a, b));
      const ids = new Set(latestTradePerAgent(complete.map(p => ({ id: p.id, status: p.status, tempId: p.temp_id, openedAt: p.opened_at, exitAt: p.closed_at }))).map(p => p.id));
      positions = complete.filter(p => ids.has(p.id));
    }
    const out: PlanVsResultRow[] = [];
    for (const p of positions) {
      if (!p.opened_at) continue;
      const side = p.side === "short" ? "short" : "long";
      const from = Date.parse(p.opened_at);
      const to = p.closed_at ? Date.parse(p.closed_at) + 60_000 : Date.now();
      // Exit fills: paper fills name the position; live fills match TEMP, pair and time.
      const { data: fills } = await context.supabase
        .from("employment_events")
        .select("at,payload")
        .eq("type", "fill")
        .eq("temp_id", p.temp_id)
        .gte("at", p.opened_at)
        .lte("at", new Date(to + 5 * 60_000).toISOString())
        .limit(50);
      const exits = (fills ?? [])
        .map((f) => ({ at: f.at, f: (f.payload ?? {}) as { side?: string; symbol?: string; price?: number; size?: number; mode?: string; tradeId?: string } }))
        .filter(({ f }) => f.mode === p.mode && f.side === (side === "long" ? "sell" : "buy"))
        .filter(({ f }) => (p.mode === "paper" ? String(f.tradeId ?? "").includes(p.id) : canonicalPair(String(f.symbol ?? ""))?.id === p.pair));
      const size = exits.reduce((s, e) => s + (Number(e.f.size) || 0), 0);
      const exitPrice = size > 0 ? exits.reduce((s, e) => s + (Number(e.f.price) || 0) * (Number(e.f.size) || 0), 0) / size : null;
      const exitAt = exits.length ? exits.map((e) => e.at).sort().at(-1) ?? p.closed_at : p.closed_at;
      // Candles: 1-minute where kept, otherwise 5-minute.
      let minutes: number | null = null;
      let candles: { t: number; h: number; l: number }[] = [];
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { fetchAllPages } = await import("@/lib/paged");
      for (const iv of [1, 5]) {
        // Candles are server-only market data: read with the service role; the pair and window come from the holder's own position.
        // Paged: the database returns at most 1,000 rows per request, and a
        // two-day trade has ~2,900 one-minute candles. A single capped read
        // cut the window short and reported later crossings as "not reached".
        const cs = await fetchAllPages(
          (a, b) =>
            supabaseAdmin
              .from("candles")
              .select("open_time,high,low")
              .eq("pair", p.pair)
              .eq("interval_minutes", iv)
              .gte("open_time", new Date(from - iv * 60_000).toISOString())
              .lt("open_time", new Date(to).toISOString())
              .order("open_time", { ascending: true })
              .range(a, b),
          50_000,
        );
        if (cs && cs.length > 0) {
          minutes = iv;
          candles = cs.map((c) => ({ t: Date.parse(c.open_time), h: Number(c.high), l: Number(c.low) }));
          break;
        }
      }
      const stop = Number(p.stop_price) > 0 ? Number(p.stop_price) : null;
      const target = p.target_price === null ? null : Number(p.target_price);
      const crossings = minutes === null ? { stopHitAtMs: null, targetHitAtMs: null } : firstCrossings({ side, stop, target, candles, fromMs: from, toMs: to, intervalMs: minutes * 60_000 });
      const recordedLate = /had already sold/.test(p.last_note ?? "") && p.last_evaluated_at ? Date.parse(p.last_evaluated_at) : null;
      const v = planVerdict({
        side, status: p.status, stop, target, closeReason: p.close_reason, exitAtMs: exitAt ? Date.parse(exitAt) : null, exitPrice,
        recordedAtMs: recordedLate, crossings, lastNote: p.last_note, venueName: p.venue === "kraken" ? "Kraken" : p.venue,
      });
      out.push({
        id: p.id, tempId: p.temp_id, pair: p.pair, venue: p.venue, mode: p.mode, status: p.status, side, entry: p.entry_price === null ? null : Number(p.entry_price), openedAt: p.opened_at,
        stop, target,
        stopHitAt: crossings.stopHitAtMs === null ? null : new Date(crossings.stopHitAtMs).toISOString(),
        targetHitAt: crossings.targetHitAtMs === null ? null : new Date(crossings.targetHitAtMs).toISOString(),
        exitAt: p.status === "closed" ? exitAt : null, exitPrice: p.status === "closed" ? exitPrice : null,
        verdict: v.verdict, followed: v.followed, reason: v.reason, slippagePct: v.slippagePct, candleMinutes: minutes,
      });
    }
    return out;
  });
