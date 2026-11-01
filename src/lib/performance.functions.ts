import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { parseFillPayload, type FillPayload } from "@/domain/fills";
import { DEFAULT_RANGE, RANGES, foldTotalLine, windowFor, type RangeKey, type TotalLine } from "@/domain/performance";
import { MIN_PUBLIC_HOLDERS, aggregateCollectionTotal, aggregatePublicLine, holdersByVenue, publicWindow, type CollectionTotal, type PublicLine } from "@/domain/collection-performance";
import { DEFAULT_TAKER_RATE } from "@/domain/fees";

/**
 * Home page chart data. The public function returns collection-wide
 * aggregates only: bucket times, cumulative USD and masked counts. No temp
 * ids, user ids, addresses, symbols, order/trade ids or individual fill
 * size/price/side ever leave the server.
 */

export interface PublicPerformance {
  /** Collection LIVE total and PAPER total, realised plus open, never summed together. */
  readonly totals: readonly CollectionTotal[];
  /** Per-venue LIVE splits: only venues with 3 or more holders appear at all. */
  readonly lines: readonly PublicLine[];
  readonly robinhoodConfigured: boolean;
  readonly computedAt: number;
  readonly range: RangeKey;
  readonly startMs: number;
}

const rangeInput = (d: unknown) =>
  z.object({ range: z.enum(RANGES).default(DEFAULT_RANGE) }).parse(d ?? {});

const cache = new Map<RangeKey, { at: number; value: PublicPerformance }>();
/** The public chart refreshes once a minute; one server read serves every visitor in that minute. */
const TTL_MS = 60_000;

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
    const { collectionFills, publiclyShownHolders } = await import("@/lib/collection-scope.server");
    const [rows, shown] = await Promise.all([collectionFills(), publiclyShownHolders()]);
    const fills = rows.map((r) => r.fill);
    const win = publicWindow(windowFor(input.range, now, earliest(fills)));
    const { marksFor } = await import("@/lib/marks.server");
    const marks = await marksFor(fills, win.startMs, win.endMs);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { count } = await supabaseAdmin.from("robinhood_credentials").select("user_id", { count: "exact", head: true });
    const live = rows.filter((r) => r.fill.mode === "live");
    const paper = rows.filter((r) => r.fill.mode === "paper");
    const liveVenues = holdersByVenue(live);
    // A venue split is made only when that venue has a crowd of its own; otherwise it would show who trades there.
    const venueLine = (id: "kraken_live" | "robinhood_live", venue: string): PublicLine[] =>
      (liveVenues.get(venue) ?? 0) >= MIN_PUBLIC_HOLDERS ? [aggregatePublicLine(id, live.filter((r) => r.fill.venue === venue), win, marks, DEFAULT_TAKER_RATE)] : [];
    const value: PublicPerformance = {
      totals: [
        aggregateCollectionTotal("collection_live", live, win, marks, DEFAULT_TAKER_RATE, shown),
        aggregateCollectionTotal("collection_paper", paper, win, marks, DEFAULT_TAKER_RATE, shown),
      ],
      lines: [...venueLine("kraken_live", "kraken"), ...venueLine("robinhood_live", "robinhood")],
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

export interface StrategyLine {
  readonly key: string;
  readonly name: string;
  /** The line's venue: its colour comes from it (Kraken purple, Robinhood yellow, Kalshi green, User data grey). */
  readonly venue: import("@/domain/chart-colours").ChartVenueKey;
  readonly colour: string;
  readonly mode: "paper" | "live";
  readonly line: TotalLine;
}

/**
 * The owner chart: the signed-in holder's own fills, one line per strategy
 * and mode (paper dashed, live solid), realised plus open P&L. RLS scopes
 * every read to the caller.
 */
export const myStrategyPerformance = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(rangeInput)
  .handler(async ({ context, data: input }): Promise<{ lines: readonly StrategyLine[]; startMs: number }> => {
    const { fetchAllPages } = await import("@/lib/paged");
    const { attributeFills, strategyColour, UNATTRIBUTED } = await import("@/domain/strategy-performance");
    const db = context.supabase;
    let rows: { payload: unknown }[];
    try {
      rows = await fetchAllPages((from, to) =>
        db.from("employment_events").select("payload").eq("user_id", context.userId).eq("type", "fill").order("at", { ascending: true }).order("id", { ascending: true }).range(from, to),
      );
    } catch {
      throw new Error("Your performance data is unavailable right now");
    }
    const fills = rows.map((r) => parseFillPayload((r.payload ?? {}) as Record<string, unknown>)).filter((f): f is FillPayload => f !== null);
    const [{ data: props }, { data: pos }, { data: strats }] = await Promise.all([
      db.from("proposals").select("venue_order_id,strategy_id").eq("user_id", context.userId).not("venue_order_id", "is", null).not("strategy_id", "is", null).limit(5000),
      db.from("positions").select("strategy_id,pair,mode,opened_at,closed_at,venue").eq("user_id", context.userId).limit(5000),
      db.from("strategies").select("id,name,kind,source,params,armed").eq("user_id", context.userId),
    ]);
    const byOrder = new Map<string, string>();
    for (const p of props ?? []) if (p.venue_order_id && p.strategy_id) byOrder.set(p.venue_order_id, p.strategy_id);
    const positions = (pos ?? []).map((p) => ({ strategyId: p.strategy_id, pair: p.pair, mode: p.mode, openedAtMs: p.opened_at ? Date.parse(p.opened_at) : null, closedAtMs: p.closed_at ? Date.parse(p.closed_at) : null }));
    const venueOf = new Map<string, string>();
    for (const p of pos ?? []) if (p.strategy_id && !venueOf.has(p.strategy_id)) venueOf.set(p.strategy_id, p.venue);
    const groups = attributeFills(fills, byOrder, positions);
    const win = windowFor(input.range, Date.now(), earliest(fills));
    const { marksFor } = await import("@/lib/marks.server");
    const marks = await marksFor(fills, win.startMs, win.endMs);
    const { strategyLabel } = await import("@/domain/strategy-names");
    const { chartVenueOf, VENUE_LINE_COLOUR } = await import("@/domain/chart-colours");
    const lines: StrategyLine[] = [];
    for (const [sid, list] of groups) {
      const s = (strats ?? []).find((x) => x.id === sid);
      const name = sid === UNATTRIBUTED ? "Unattributed fills" : s ? strategyLabel({ name: s.name, armed: s.armed }) : "Deleted strategy";
      // Venue colour always; a line with no saved strategy takes the venue its fills came from.
      const venue = chartVenueOf(s ? { kind: s.kind, source: s.source, venue: venueOf.get(sid) ?? list[0]?.venue ?? null } : { venue: list[0]?.venue ?? null });
      const colour = s ? strategyColour({ kind: s.kind, source: s.source, venue: venueOf.get(sid) ?? list[0]?.venue ?? null }) : VENUE_LINE_COLOUR[venue];
      for (const mode of ["live", "paper"] as const) {
        const mine = list.filter((f) => f.mode === mode);
        if (mine.length === 0) continue;
        lines.push({ key: `${sid}:${mode}`, name, venue, colour, mode, line: foldTotalLine(mode === "live" ? "mine_live" : "mine_paper", mine, win, marks, DEFAULT_TAKER_RATE) });
      }
    }
    return { startMs: win.startMs, lines };
  });
