import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Kalshi Event Edge: settings, scanner, settled-contract backtest and the strategy comparison. Read-only toward Kalshi. */

async function paramsFor(userId: string) {
  const { readEventEdgeParams } = await import("@/domain/kalshi-event-edge");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.from("event_edge_settings").select("params,updated_at").eq("user_id", userId).maybeSingle();
  return { params: readEventEdgeParams(data?.params), saved: data !== null, updatedAt: data?.updated_at ?? null };
}

export const readEventEdgeSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => paramsFor(context.userId));

export const saveEventEdgeSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ params: z.record(z.string(), z.unknown()) }).parse(d))
  .handler(async ({ data, context }) => {
    const { eventEdgeParamsSchema } = await import("@/domain/kalshi-event-edge");
    const parsed = eventEdgeParamsSchema.safeParse(data.params);
    if (!parsed.success) return { ok: false as const, error: parsed.error.issues.map((i) => `${i.path.join(".") || "settings"}: ${i.message}`).join("; ") };
    const { eventEdgeStopProblem } = await import("@/domain/stop-required");
    const noStop = eventEdgeStopProblem(parsed.data);
    if (noStop) return { ok: false as const, error: noStop };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("event_edge_settings")
      .upsert({ user_id: context.userId, params: parsed.data as never, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
    if (error) return { ok: false as const, error: "The settings could not be saved." };
    return { ok: true as const };
  });

export const scanEventEdgeNow = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { params } = await paramsFor(context.userId);
    const { scanEventEdge } = await import("@/lib/kalshi-event-edge.server");
    try {
      return { ok: true as const, scan: await scanEventEdge(params, 0) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : "the Kalshi read failed" };
    }
  });

export const readEventEdgeBacktest = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { params } = await paramsFor(context.userId);
    const { eventEdgeBacktest } = await import("@/lib/kalshi-event-edge.server");
    try {
      return { ok: true as const, report: await eventEdgeBacktest(params) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : "the backtest failed" };
    }
  });

export interface CompareRow {
  readonly name: string;
  readonly kind: string;
  readonly trades: number;
  readonly winRate: number | null;
  readonly expectancyUsd: number | null;
  readonly profitFactor: number | null;
  readonly netPnlUsd: number;
  readonly maxDrawdownUsd: number;
  readonly pLoss90: number | null;
  readonly fromMs: number | null;
  readonly toMs: number | null;
  readonly computedAt: string;
}

const NAMES: Record<string, string> = {
  reentry: "Re-entry (Kraken spot, long)",
  pullback: "Perfect Pullback (Kraken spot, long)",
  short: "Short (paper)",
  kalshi_perps: "Kalshi Perps (paper)",
  hedge_point_flow: "The Hedge Point, Order Flow Only",
};

/** Latest cached backtest of every strategy, side by side. Nothing is recomputed here. */
export const compareStrategies = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<CompareRow[]> => {
    const { supabaseAdmin: d } = await import("@/integrations/supabase/client.server");
    const [{ data: prob }, { data: edge }] = await Promise.all([
      d.from("backtests").select("scope,result,computed_at").eq("kind", "probability").order("computed_at", { ascending: false }).limit(50),
      d.from("backtests").select("result,computed_at").eq("kind", "event_edge").order("computed_at", { ascending: false }).limit(1),
    ]);
    const rows: CompareRow[] = [];
    const seen = new Set<string>();
    for (const r of prob ?? []) {
      const res = r.result as {
        kind?: string;
        backtest?: { trades: number; winRate: number | null; expectancyUsd: number | null; profitFactor: number | null; netPnlUsd: number; maxDrawdownUsd: number; fromMs: number | null; toMs: number | null };
        monteCarlo?: { pLoss90?: number | null };
      };
      const kind = res.kind ?? r.scope.split(":")[0]!;
      if (seen.has(kind) || !res.backtest) continue;
      seen.add(kind);
      rows.push({ name: NAMES[kind] ?? kind, kind, ...res.backtest, pLoss90: res.monteCarlo?.pLoss90 ?? null, computedAt: r.computed_at });
    }
    const e = edge?.[0]?.result as { summary?: { stats: { trades: number; winRate: number | null; expectancyUsd: number | null; profitFactor: number | null; netPnlUsd: number; maxDrawdownUsd: number }; fromMs: number | null; toMs: number | null } } | undefined;
    if (e?.summary) rows.push({ name: "Kalshi Event Edge (settled contracts)", kind: "event_edge", ...e.summary.stats, pLoss90: null, fromMs: e.summary.fromMs, toMs: e.summary.toMs, computedAt: edge![0]!.computed_at });
    return rows;
  });
