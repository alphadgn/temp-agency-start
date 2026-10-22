import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export interface OpenPositionView {
  readonly id: string;
  readonly tempId: number;
  readonly venue: string;
  readonly mode: string;
  readonly pair: string;
  readonly status: string;
  readonly openedQty: number;
  readonly remainingQty: number;
  readonly entry: number | null;
  readonly stop: number;
  readonly target: number | null;
  readonly trimsDone: number;
  readonly mark: number | null;
  /** Null when there is no price: never guessed. */
  readonly unrealisedUsd: number | null;
  readonly realisedUsd: number;
  readonly protectiveOrder: boolean;
  readonly lastNote: string | null;
  readonly openedAt: string | null;
  /** "short" only for PAPER shorts. */
  readonly side: "long" | "short";
}

/** The holder's own open and pending positions, read as the holder (RLS), marked from Kraken public prices. */
export const listOpenPositions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<OpenPositionView[]> => {
    const { data, error } = await context.supabase
      .from("positions")
      .select("*")
      .in("status", ["pending_entry", "open"])
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    const { spotMarkCents } = await import("@/lib/kraken-board.server");
    const { unrealisedUsd, shortUnrealisedUsd } = await import("@/domain/exits");
    const { DEFAULT_TAKER_RATE } = await import("@/domain/fees");
    const marks = new Map<string, number | null>();
    for (const pair of new Set((data ?? []).map((r) => r.pair))) {
      try {
        const c = await spotMarkCents(pair);
        marks.set(pair, c === null ? null : c / 100);
      } catch {
        marks.set(pair, null);
      }
    }
    return (data ?? []).map((r) => {
      const mark = marks.get(r.pair) ?? null;
      const entry = r.entry_price === null ? null : Number(r.entry_price);
      return {
        id: r.id,
        tempId: r.temp_id,
        venue: r.venue,
        mode: r.mode,
        pair: r.pair,
        status: r.status,
        openedQty: Number(r.opened_qty),
        remainingQty: Number(r.remaining_qty),
        entry,
        stop: Number(r.stop_price),
        target: r.target_price === null ? null : Number(r.target_price),
        trimsDone: r.trims_done,
        mark,
        unrealisedUsd: entry === null ? null : (r.side === "short" ? shortUnrealisedUsd : unrealisedUsd)({ remainingQty: Number(r.remaining_qty), entry }, mark, DEFAULT_TAKER_RATE),
        realisedUsd: Number(r.realised_usd),
        protectiveOrder: r.protective_order_id !== null,
        lastNote: r.last_note,
        openedAt: r.opened_at,
        side: r.side === "short" ? "short" : "long",
      };
    });
  });
