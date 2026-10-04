import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { foldLine, rowFromPayload, type FillRow, type PerfLine } from "@/domain/performance";

/**
 * Home page chart data. The public function returns collection-wide
 * aggregates only: timestamps, cumulative USD and counts. No user ids,
 * emails, addresses, order ids or per-holder rows ever leave the server.
 */

export interface PublicPerformance {
  readonly lines: readonly PerfLine[];
  readonly robinhoodConfigured: boolean;
  readonly computedAt: number;
}

let cache: { at: number; value: PublicPerformance } | null = null;
const TTL_MS = 10_000;

export const publicPerformance = createServerFn({ method: "GET" }).handler(
  async (): Promise<PublicPerformance> => {
    const now = Date.now();
    if (cache && now - cache.at < TTL_MS) return cache.value;
    // Aggregate across every holder: the only way to total the collection.
    // Rows stay inside this handler; only the folded lines are returned.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("employment_events")
      .select("user_id,temp_id,at,payload")
      .eq("type", "financial_result")
      .order("at", { ascending: true })
      .limit(20_000);
    if (error) throw new Error("Performance data is unavailable right now");
    const rows: FillRow[] = [];
    for (const r of data ?? []) {
      const p = (r.payload ?? {}) as Record<string, unknown>;
      const row = rowFromPayload(`${r.user_id}:${r.temp_id}:${String(p["positionId"])}`, r.at, p);
      if (row) rows.push(row);
    }
    const { robinhoodTransport } = await import("@/lib/robinhood.server");
    const value: PublicPerformance = {
      lines: [
        foldLine("collection_paper", rows, (r) => r.mode === "paper"),
        foldLine("kraken_live", rows, (r) => r.mode === "live" && r.venue === "kraken"),
        foldLine("robinhood_live", rows, (r) => r.mode === "live" && r.venue === "robinhood"),
      ],
      robinhoodConfigured: robinhoodTransport() !== null,
      computedAt: now,
    };
    cache = { at: now, value };
    return value;
  },
);

/** The signed-in holder's own two lines. RLS scopes the read to them. */
export const myPerformance = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ lines: readonly PerfLine[] }> => {
    const { data, error } = await context.supabase
      .from("employment_events")
      .select("temp_id,at,payload")
      .eq("user_id", context.userId)
      .eq("type", "financial_result")
      .order("at", { ascending: true })
      .limit(5_000);
    if (error) throw new Error("Your performance data is unavailable right now");
    const rows: FillRow[] = [];
    for (const r of data ?? []) {
      const p = (r.payload ?? {}) as Record<string, unknown>;
      const row = rowFromPayload(`${r.temp_id}:${String(p["positionId"])}`, r.at, p);
      if (row) rows.push(row);
    }
    return {
      lines: [
        foldLine("mine_paper", rows, (r) => r.mode === "paper"),
        foldLine("mine_live", rows, (r) => r.mode === "live"),
      ],
    };
  });
