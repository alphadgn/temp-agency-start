import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";

/**
 * Aggregate price-store coverage (pair, candle count, first and last time).
 * Raw candles stay server-only; the service client is loaded inside the handler
 * after the caller is signed in, and only aggregate rows are returned.
 */
export const readCandleCoverage = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async () => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.rpc("candle_coverage");
    if (error) {
      console.error("candle_coverage", error.message);
      return { rows: [] as { pair: string; candles: number; since: string | null }[], error: "price history unavailable" };
    }
    return { rows: (data ?? []).map((r) => ({ pair: r.pair, candles: Number(r.candles), since: r.since })), error: null as string | null };
  });
