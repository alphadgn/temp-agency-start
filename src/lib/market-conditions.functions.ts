import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export interface MarketConditionRow {
  readonly asset: string;
  readonly createdAt: string;
  readonly price: number | null;
  readonly lean: "long" | "short" | "no_trade";
  readonly confidence: "low" | "medium" | "high";
  readonly entryIdea: string | null;
  readonly invalidation: number | null;
  readonly indicators: { rsi14: number | null; ema20: number | null; ema50: number | null; trend: string; volumeRatio: number | null; confluence?: import("@/domain/market-confluence").Confluence; overlays?: import("@/domain/market-overlays").MarketOverlays; analysis?: import("@/domain/review-suite").PairAnalysis | null; researcher?: import("@/domain/researcher-packet").ResearcherPacket; pair?: string; name?: string; unavailable?: boolean; checklist?: { setup?: boolean; basePassed?: boolean; checks?: { id: string; label: string; state: "pass" | "fail" | "na"; detail: string }[] } };
  readonly reason: string;
}

/** Latest run's assessments (public market data; read server-side only). */
export const readMarketConditions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ rows: MarketConditionRow[] }> => {
    const { requireAdminRole } = await import("@/lib/admin.server");
    await requireAdminRole(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: last } = await supabaseAdmin.from("market_conditions").select("run_id").order("created_at", { ascending: false }).limit(1);
    const runId = last?.[0]?.run_id;
    if (!runId) return { rows: [] };
    const { data } = await supabaseAdmin.from("market_conditions").select("*").eq("run_id", runId).order("asset");
    return {
      rows: (data ?? []).map((r) => ({
        asset: r.asset,
        createdAt: r.created_at,
        price: r.price === null ? null : Number(r.price),
        lean: r.lean as MarketConditionRow["lean"],
        confidence: r.confidence as MarketConditionRow["confidence"],
        entryIdea: r.entry_idea,
        invalidation: r.invalidation === null ? null : Number(r.invalidation),
        indicators: r.indicators as unknown as MarketConditionRow["indicators"],
        reason: r.reason,
      })),
    };
  });

/** Manual run for the preview demo; refused if the last run is under 15 minutes old. */
export const runMarketConditionsNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; error?: string }> => {
    const { requireAdminRole } = await import("@/lib/admin.server");
    await requireAdminRole(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: last } = await supabaseAdmin.from("market_conditions").select("created_at").order("created_at", { ascending: false }).limit(1);
    const at = last?.[0]?.created_at;
    if (at && Date.now() - new Date(at).getTime() < 15 * 60_000) return { ok: false, error: "Updated less than 15 minutes ago." };
    const { runMarketConditions } = await import("@/lib/market-conditions.server");
    const r = await runMarketConditions(Date.now(), { force: true });
    return r.ran ? { ok: true } : { ok: false, error: r.errors[0] ?? "Kraken public data could not be read." };
  });
