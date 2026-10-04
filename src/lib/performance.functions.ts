import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { parseFillPayload, type FillPayload } from "@/domain/fills";
import { DEFAULT_RANGE, RANGES, foldLine, windowFor, type PerfLine, type RangeKey } from "@/domain/performance";

/**
 * Home page chart data. The public function returns collection-wide
 * aggregates only: timestamps, cumulative USD, fill amounts and counts. No
 * user ids, emails, addresses, order ids or trade ids ever leave the server.
 */

export interface PublicPerformance {
  readonly lines: readonly PerfLine[];
  readonly robinhoodConfigured: boolean;
  readonly computedAt: number;
  readonly range: RangeKey;
  readonly startMs: number;
}

const rangeInput = (d: unknown) =>
  z.object({ range: z.enum(RANGES).default(DEFAULT_RANGE) }).parse(d ?? {});

const cache = new Map<RangeKey, { at: number; value: PublicPerformance }>();
const TTL_MS = 10_000;

function earliest(fills: readonly FillPayload[]): number | null {
  let m: number | null = null;
  for (const f of fills) {
    const t = Date.parse(f.filledAt);
    if (Number.isFinite(t) && (m === null || t < m)) m = t;
  }
  return m;
}

export const publicPerformance = createServerFn({ method: "GET" })
  .inputValidator(rangeInput)
  .handler(async ({ data: input }): Promise<PublicPerformance> => {
    const now = Date.now();
    const hit = cache.get(input.range);
    if (hit && now - hit.at < TTL_MS) return hit.value;
    // Aggregate across every holder: the only way to total the collection.
    // Rows stay inside this handler; only folded lines are returned.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("employment_events")
      .select("payload")
      .eq("type", "fill")
      .order("at", { ascending: true })
      .limit(50_000);
    if (error) throw new Error("Performance data is unavailable right now");
    const fills = (data ?? [])
      .map((r) => parseFillPayload((r.payload ?? {}) as Record<string, unknown>))
      .filter((f): f is FillPayload => f !== null);
    const win = windowFor(input.range, now, earliest(fills));
    const { robinhoodTransport } = await import("@/lib/robinhood.server");
    const value: PublicPerformance = {
      lines: [
        foldLine("collection_paper", fills.filter((f) => f.mode === "paper"), win),
        foldLine("kraken_live", fills.filter((f) => f.mode === "live" && f.venue === "kraken"), win),
        foldLine("robinhood_live", fills.filter((f) => f.mode === "live" && f.venue === "robinhood"), win),
      ],
      robinhoodConfigured: robinhoodTransport() !== null,
      computedAt: now,
      range: input.range,
      startMs: win.startMs,
    };
    cache.set(input.range, { at: now, value });
    return value;
  });

/** The signed-in holder's own two lines. RLS scopes the read to them. */
export const myPerformance = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(rangeInput)
  .handler(async ({ context, data: input }): Promise<{ lines: readonly PerfLine[]; startMs: number }> => {
    const { data, error } = await context.supabase
      .from("employment_events")
      .select("payload")
      .eq("user_id", context.userId)
      .eq("type", "fill")
      .order("at", { ascending: true })
      .limit(10_000);
    if (error) throw new Error("Your performance data is unavailable right now");
    const fills = (data ?? [])
      .map((r) => parseFillPayload((r.payload ?? {}) as Record<string, unknown>))
      .filter((f): f is FillPayload => f !== null);
    const win = windowFor(input.range, Date.now(), earliest(fills));
    return {
      startMs: win.startMs,
      lines: [
        foldLine("mine_paper", fills.filter((f) => f.mode === "paper"), win),
        foldLine("mine_live", fills.filter((f) => f.mode === "live"), win),
      ],
    };
  });
