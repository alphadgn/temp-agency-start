import type { SupabaseClient } from "@supabase/supabase-js";
import {
  attributedLiveCloses,
  isForcedLiveClose,
  liveClosePoints,
  type LiveFillForXp,
  type LivePositionForXp,
} from "@/domain/live-route";

/**
 * Records each closed live position against the TEMP that placed it and stores
 * that close's live XP. Reads fills and positions only. Does not place, approve,
 * or cancel an order, and does not run an exit.
 */

const SCORE_TABLE = "temp_live_close_scores";

interface PositionRow {
  id: string;
  user_id: string;
  temp_id: number;
  pair: string;
  symbol: string;
  opened_at: string;
  closed_at: string;
  close_reason: string | null;
}

interface FillRow {
  user_id: string;
  temp_id: number;
  at: string;
  payload: unknown;
}

interface ScoreInsert {
  position_id: string;
  token_id: number;
  user_id: string;
  net_usd: number;
  closed_at: string;
  forced: boolean;
  live_xp: number;
}

function scoreWriter(db: SupabaseClient) {
  return db as unknown as {
    from(table: typeof SCORE_TABLE): {
      upsert(
        rows: ScoreInsert[],
        options: { onConflict: "position_id" },
      ): PromiseLike<{ error: { message: string } | null }>;
    };
  };
}

function readFill(row: FillRow): LiveFillForXp | null {
  if (!row.payload || typeof row.payload !== "object") return null;
  const payload = row.payload as Record<string, unknown>;
  const mode = payload["mode"];
  const symbol = payload["symbol"];
  const realisedUsd = payload["realisedUsd"];
  const filledAtRaw = payload["filledAt"];
  if (mode !== "live" || typeof symbol !== "string") return null;
  if (typeof realisedUsd !== "number" || !Number.isFinite(realisedUsd)) return null;
  const filledAt = typeof filledAtRaw === "string" ? filledAtRaw : row.at;
  const filledAtMs = Date.parse(filledAt);
  if (!Number.isFinite(filledAtMs) || !Number.isInteger(row.temp_id)) return null;
  return {
    tokenId: row.temp_id,
    userId: row.user_id,
    symbol,
    filledAtMs,
    realisedUsd,
  };
}

/** Refresh per-TEMP live XP from closed live positions and their fee-net fills. */
export async function syncTempLiveXp(): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { fetchAllPages } = await import("@/lib/paged");
  const [positionRows, fillRows] = await Promise.all([
    fetchAllPages<PositionRow>((from, to) =>
      supabaseAdmin
        .from("positions")
        .select("id,user_id,temp_id,pair,symbol,opened_at,closed_at,close_reason")
        .eq("mode", "live")
        .eq("status", "closed")
        .not("temp_id", "is", null)
        .not("opened_at", "is", null)
        .not("closed_at", "is", null)
        .order("id", { ascending: true })
        .range(from, to),
    ),
    fetchAllPages<FillRow>((from, to) =>
      supabaseAdmin
        .from("employment_events")
        .select("user_id,temp_id,at,payload")
        .eq("type", "fill")
        .eq("payload->>mode", "live")
        .not("payload->>realisedUsd", "is", null)
        .order("id", { ascending: true })
        .range(from, to),
    ),
  ]);
  const positions = positionRows.flatMap((row): LivePositionForXp[] => {
    const openedAtMs = Date.parse(row.opened_at);
    const closedAtMs = Date.parse(row.closed_at);
    if (!Number.isInteger(row.temp_id) || row.temp_id < 1 || row.temp_id > 2222) return [];
    if (!Number.isFinite(openedAtMs) || !Number.isFinite(closedAtMs)) return [];
    return [
      {
        id: row.id,
        tokenId: row.temp_id,
        userId: row.user_id,
        pair: row.pair,
        symbol: row.symbol,
        openedAtMs,
        closedAtMs,
        closeReason: row.close_reason,
      },
    ];
  });
  const fills = fillRows.flatMap((row) => {
    const fill = readFill(row);
    return fill ? [fill] : [];
  });
  const closes = attributedLiveCloses(positions, fills);
  const points = liveClosePoints(closes);
  const netById = new Map(closes.map((close) => [close.id, close.netUsd]));
  const rows: ScoreInsert[] = positions.map((position) => ({
    position_id: position.id,
    token_id: position.tokenId,
    user_id: position.userId,
    net_usd: netById.get(position.id) ?? 0,
    closed_at: new Date(position.closedAtMs).toISOString(),
    forced: isForcedLiveClose(position.closeReason),
    live_xp: points.get(position.id) ?? 0,
  }));
  const writer = scoreWriter(supabaseAdmin);
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await writer
      .from(SCORE_TABLE)
      .upsert(rows.slice(i, i + 200), { onConflict: "position_id" });
    if (error) throw new Error("Live XP scores could not be recorded.");
  }
}
