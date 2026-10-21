import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { parseFillPayload, type FillPayload } from "@/domain/fills";
import { DEFAULT_RANGE, RANGES, foldTotalLine, windowFor, type RangeKey, type TotalLine } from "@/domain/performance";
import { aggregatePublicLine, publicWindow, type PublicLine } from "@/domain/collection-performance";
import { DEFAULT_TAKER_RATE } from "@/domain/fees";

/**
 * Home page chart data. The public function returns collection-wide
 * aggregates only: bucket times, cumulative USD and masked counts. No temp
 * ids, user ids, addresses, symbols, order/trade ids or individual fill
 * size/price/side ever leave the server.
 */

export interface PublicPerformance {
  readonly lines: readonly PublicLine[];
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
    const { collectionFills } = await import("@/lib/collection-scope.server");
    const rows = await collectionFills();
    const fills = rows.map((r) => r.fill);
    const win = publicWindow(windowFor(input.range, now, earliest(fills)));
    const { marksFor } = await import("@/lib/marks.server");
    const marks = await marksFor(fills, win.startMs, win.endMs);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { count } = await supabaseAdmin.from("robinhood_credentials").select("user_id", { count: "exact", head: true });
    const value: PublicPerformance = {
      lines: [
        aggregatePublicLine("collection_paper", rows.filter((r) => r.fill.mode === "paper"), win, marks, DEFAULT_TAKER_RATE),
        aggregatePublicLine("kraken_live", rows.filter((r) => r.fill.mode === "live" && r.fill.venue === "kraken"), win, marks, DEFAULT_TAKER_RATE),
        aggregatePublicLine("robinhood_live", rows.filter((r) => r.fill.mode === "live" && r.fill.venue === "robinhood"), win, marks, DEFAULT_TAKER_RATE),
      ],
      robinhoodConfigured: (count ?? 0) > 0,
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
  .handler(async ({ context, data: input }): Promise<{ lines: readonly TotalLine[]; startMs: number }> => {
    const { fetchAllPages } = await import("@/lib/paged");
    let data: { payload: unknown }[];
    try {
      data = await fetchAllPages((from, to) =>
        context.supabase
          .from("employment_events")
          .select("payload")
          .eq("user_id", context.userId)
          .eq("type", "fill")
          .order("at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      );
    } catch {
      throw new Error("Your performance data is unavailable right now");
    }
    const fills = (data ?? [])
      .map((r) => parseFillPayload((r.payload ?? {}) as Record<string, unknown>))
      .filter((f): f is FillPayload => f !== null);
    const win = windowFor(input.range, Date.now(), earliest(fills));
    const { marksFor } = await import("@/lib/marks.server");
    const marks = await marksFor(fills, win.startMs, win.endMs);
    return {
      startMs: win.startMs,
      lines: [
        foldTotalLine("mine_paper", fills.filter((f) => f.mode === "paper"), win, marks, DEFAULT_TAKER_RATE),
        foldTotalLine("mine_live", fills.filter((f) => f.mode === "live"), win, marks, DEFAULT_TAKER_RATE),
      ],
    };
  });
