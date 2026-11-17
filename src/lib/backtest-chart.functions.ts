import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
import type { ChartSeries, ChartVenue } from "@/domain/backtest-chart";
import { STRATEGY_NAMES } from "@/domain/strategy-names";

const STRATEGY_NAME: Record<string, string> = {
  reentry: STRATEGY_NAMES.reentry,
  mykraken: STRATEGY_NAMES.myKraken,
  pullback: STRATEGY_NAMES.pullback,
  hedge: STRATEGY_NAMES.hedgeFlow,
  combined: "Combined",
  all: "All three (picker)",
};

/**
 * Lines for the Strategies page backtest chart: saved backtests with a stored
 * daily/weekly equity series (read with the service role, never from the
 * browser) plus the caller's own live and paper fills as realised P&L.
 */
export const backtestChartSeries = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }): Promise<{ series: ChartSeries[]; nowMs: number }> => {
    const { assetOfSymbol, realisedLine, strategyFilterName } = await import("@/domain/backtest-chart");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const series: ChartSeries[] = [];

    // Backtests: rows that store `equity_daily` (founder review and sweep pickers / passing configurations).
    const { data: bt, error } = await supabaseAdmin
      .from("backtests")
      .select("id,scope,params,result->equity_daily,result->label")
      .eq("kind", "strategy_compare")
      .not("result->equity_daily", "is", null)
      .limit(500);
    if (error) throw new Error(error.message);
    for (const r of (bt ?? []) as unknown as { id: string; scope: string; params: Record<string, unknown> | null; equity_daily: { d: string; pnl: number }[] | null; label: string | null }[]) {
      const eq = Array.isArray(r.equity_daily) ? r.equity_daily : [];
      if (eq.length === 0) continue;
      const review = r.scope.startsWith("founder-review-");
      const picker = /-picker-/.exec(r.scope) !== null;
      const key = String(r.params?.["strategy"] ?? r.params?.["picker"] ?? "").replace("hedge-flow", "hedge");
      const strategy = strategyFilterName(STRATEGY_NAME[key] ?? key);
      const pairs = Array.isArray(r.params?.["pairs"]) ? (r.params!["pairs"] as string[]) : ["XBT/USDC", "ETH/USDC", "SOL/USDC"];
      const tag = review ? r.scope.replace("founder-review-2026-10-31-", "review ") : picker ? "walk-forward picker, out of sample" : (r.label ?? r.scope);
      series.push({
        id: `bt:${r.id}`,
        label: `${strategy}: ${tag}`,
        strategy,
        // My Kraken strategy is a holder-made (User data) strategy: grey, like every User data line.
        venue: key === "mykraken" ? "user" : "kraken",
        assets: [...new Set(pairs.map(assetOfSymbol))],
        source: "backtest",
        points: eq.map((p) => ({ t: Date.parse(`${p.d}T00:00:00Z`), pnl: p.pnl })),
        ...(review ? { extra: true } : {}),
      });
    }

    // The caller's own fills, split per strategy, mode and asset.
    const { fetchAllPages } = await import("@/lib/paged");
    const { parseFillPayload } = await import("@/domain/fills");
    const { attributeFills, UNATTRIBUTED } = await import("@/domain/strategy-performance");
    const db = context.supabase;
    const rows = await fetchAllPages((from, to) =>
      db.from("employment_events").select("payload").eq("user_id", context.userId).eq("type", "fill").order("at", { ascending: true }).order("id", { ascending: true }).range(from, to),
    );
    const fills = rows.map((r) => parseFillPayload((r.payload ?? {}) as Record<string, unknown>)).filter((f): f is NonNullable<typeof f> => f !== null);
    if (fills.length > 0) {
      const [{ data: props }, { data: pos }, { data: strats }] = await Promise.all([
        db.from("proposals").select("venue_order_id,strategy_id").eq("user_id", context.userId).not("venue_order_id", "is", null).not("strategy_id", "is", null).limit(5000),
        db.from("positions").select("strategy_id,pair,mode,opened_at,closed_at").eq("user_id", context.userId).limit(5000),
        db.from("strategies").select("id,name,source,kind,armed").eq("user_id", context.userId),
      ]);
      const byOrder = new Map<string, string>();
      for (const p of props ?? []) if (p.venue_order_id && p.strategy_id) byOrder.set(p.venue_order_id, p.strategy_id);
      const positions = (pos ?? []).map((p) => ({ strategyId: p.strategy_id, pair: p.pair, mode: p.mode, openedAtMs: p.opened_at ? Date.parse(p.opened_at) : null, closedAtMs: p.closed_at ? Date.parse(p.closed_at) : null }));
      const { strategyLabel } = await import("@/domain/strategy-names");
      const { chartVenueOf } = await import("@/domain/chart-colours");
      for (const [sid, list] of attributeFills(fills, byOrder, positions)) {
        const strat = (strats ?? []).find((s) => s.id === sid);
        const name = sid === UNATTRIBUTED ? "Unattributed fills" : strat ? strategyLabel({ name: strat.name, armed: strat.armed }) : "Deleted strategy";
        const groups = new Map<string, typeof list>();
        for (const f of list) {
          const raw = f.venue.toLowerCase();
          if (raw !== "kraken" && raw !== "robinhood" && raw !== "kalshi") continue;
          // Holder-made strategies are User data (grey) whatever exchange filled them.
          const venue = chartVenueOf({ venue: raw, source: strat?.source ?? "house", kind: strat?.kind ?? null });
          const k = `${f.mode}|${venue}|${assetOfSymbol(f.symbol)}`;
          groups.set(k, [...(groups.get(k) ?? []), f]);
        }
        for (const [k, fs] of groups) {
          const [mode, venue, asset] = k.split("|") as ["live" | "paper", ChartVenue, string];
          series.push({
            id: `fill:${sid}:${k}`,
            label: `${name}: ${asset} ${mode === "live" ? "LIVE" : "PAPER"} (realised)`,
            strategy: strategyFilterName(strat ? strat.name : name),
            venue,
            assets: [asset],
            source: mode,
            points: realisedLine(fs.map((f) => ({ at: Date.parse(f.filledAt), realisedUsd: f.realisedUsd ?? null }))),
          });
        }
      }
    }
    return { series, nowMs: Date.now() };
  });
