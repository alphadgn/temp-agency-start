import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";

export interface OpenPositionView {
  readonly id: string;
  /** The proposal that opened it: the record's positionId for the fill. */
  readonly proposalId: string | null;
  /** Venue lot precision for the base asset, when known. */
  readonly lotDecimals: number | null;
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
  /** Live, open, has a stop, and no native stop order at the venue. */
  readonly unprotected: boolean;
  readonly protectionError: string | null;
  /** Consecutive failed exit attempts; 3 or more raises the red banner. */
  readonly exitFailures: number;
  readonly exitError: string | null;
  readonly exitRetryAt: string | null;
}

/** The holder's own open and pending positions, read as the holder (RLS), marked from Kraken public prices. */
export const listOpenPositions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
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
    const lots = new Map<string, number>();
    if ((data ?? []).some((r) => r.venue === "kraken")) {
      try {
        const { assetPairs } = await import("@/lib/kraken.server");
        for (const [id, spec] of await assetPairs()) lots.set(id, spec.lotDecimals);
      } catch {
        /* precision unknown: sizes fall back to 8 places */
      }
    }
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
        proposalId: r.proposal_id ?? null,
        lotDecimals: r.venue === "kraken" ? (lots.get(r.pair) ?? null) : null,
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
        unprotected: r.mode === "live" && r.status === "open" && r.side !== "short" && Number(r.stop_price) > 0 && r.protective_order_id === null,
        protectionError: r.protection_error ?? null,
        exitFailures: r.exit_failures ?? 0,
        exitError: r.exit_last_error ?? null,
        exitRetryAt: r.exit_retry_at ?? null,
      };
    });
  });
