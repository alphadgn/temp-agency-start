import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";

export interface EntryModelSummary {
  readonly scope: string;
  readonly label: string;
  readonly computedAt: string;
  readonly passes: boolean;
  readonly auc: number | null;
  readonly brier: number | null;
  readonly trades: number | null;
  readonly netPnlUsd: number | null;
  readonly profitFactor: number | null;
  readonly reasons: readonly string[];
  readonly topFeatures: readonly string[];
}

/** The stored entry-score models (server-only table read), for the strategy pages. */
export const readEntryModels = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async (): Promise<EntryModelSummary[]> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("backtests")
      .select("scope,params,result,computed_at")
      .eq("kind", "entry_model")
      .order("computed_at", { ascending: false })
      .limit(10);
    if (error) throw new Error(error.message);
    const seen = new Set<string>();
    const out: EntryModelSummary[] = [];
    for (const r of data ?? []) {
      const kind = r.scope.endsWith("-spot") ? "spot" : "prediction";
      if (seen.has(kind)) continue;
      seen.add(kind);
      const res = (r.result ?? {}) as { passes?: boolean; oos?: { auc?: number | null; brier?: number | null }; filtered?: { trades?: number; netPnlUsd?: number; profitFactor?: number | null }; gate?: { reasons?: string[] } | null; importance?: { feature: string }[] };
      out.push({
        scope: r.scope,
        label: String((r.params as { label?: unknown } | null)?.label ?? r.scope),
        computedAt: r.computed_at,
        passes: res.passes === true,
        auc: res.oos?.auc ?? null,
        brier: res.oos?.brier ?? null,
        trades: res.filtered?.trades ?? null,
        netPnlUsd: res.filtered?.netPnlUsd ?? null,
        profitFactor: res.filtered?.profitFactor ?? null,
        reasons: res.gate?.reasons ?? [],
        topFeatures: (res.importance ?? []).slice(0, 5).map((i) => i.feature),
      });
    }
    return out;
  });
