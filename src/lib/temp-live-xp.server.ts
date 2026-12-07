import type { SupabaseClient } from "@supabase/supabase-js";

import { isForcedLiveClose, scoreLiveCloses, type TempLiveClose } from "@/domain/live-route";
import type { Database } from "@/integrations/supabase/types";

/**
 * Records each closed live position's TEMP and its live XP.
 * Positions already store the TEMP that placed the trade (`temp_id`).
 * This does not place, approve, or cancel an order, and it does not read credentials.
 * Account-ledger live closes have no TEMP column; those stay unattributed.
 */

export interface TempLiveXpSync {
  recorded: number;
  unattributedPositions: number;
  unattributedAccountCloses: number;
}

type Admin = SupabaseClient<Database>;

interface PositionClose {
  id: string;
  temp_id: number | null;
  realised_usd: number | null;
  closed_at: string | null;
  close_reason: string | null;
}

export async function syncTempLiveXp(db: Admin): Promise<TempLiveXpSync> {
  const { data, error } = await db
    .from("positions")
    .select("id, temp_id, realised_usd, closed_at, close_reason")
    .eq("mode", "live")
    .eq("status", "closed");
  if (error) throw new Error("Live closes unavailable.");
  const positions = (data ?? []) as PositionClose[];
  let unattributedPositions = 0;
  const attributed: (TempLiveClose & { id: string })[] = [];
  for (const row of positions) {
    const closedAtMs = row.closed_at ? Date.parse(row.closed_at) : NaN;
    if (
      row.temp_id == null ||
      !Number.isInteger(row.temp_id) ||
      row.temp_id < 1 ||
      row.temp_id > 2222 ||
      !Number.isFinite(closedAtMs)
    ) {
      unattributedPositions += 1;
      continue;
    }
    attributed.push({
      id: row.id,
      tokenId: row.temp_id,
      netUsd: Number(row.realised_usd ?? 0),
      closedAtMs,
      forced: isForcedLiveClose(row.close_reason),
    });
  }
  const scored = scoreLiveCloses(attributed);
  if (scored.length > 0) {
    const { error: writeError } = await db.from("temp_live_close_xp").upsert(
      scored.map((row) => ({
        position_id: row.id,
        token_id: row.tokenId,
        net_usd: row.netUsd,
        ny_day: row.nyDay,
        live_xp: row.liveXp,
        closed_at: new Date(row.closedAtMs).toISOString(),
      })),
      { onConflict: "position_id" },
    );
    if (writeError) throw new Error("Live XP record unavailable.");
  }
  const { data: existing, error: existingError } = await db.from("temp_live_close_xp").select("position_id");
  if (existingError) throw new Error("Live XP record unavailable.");
  const keep = new Set(scored.map((row) => row.id));
  const stale = (existing ?? []).map((row) => row.position_id).filter((id) => !keep.has(id));
  if (stale.length > 0) {
    const { error: deleteError } = await db.from("temp_live_close_xp").delete().in("position_id", stale);
    if (deleteError) throw new Error("Live XP record unavailable.");
  }
  const { count, error: accountError } = await db
    .from("account_trades")
    .select("id", { count: "exact", head: true })
    .eq("pool", "live")
    .not("closed_at", "is", null);
  if (accountError) throw new Error("Live closes unavailable.");
  return { recorded: scored.length, unattributedPositions, unattributedAccountCloses: count ?? 0 };
}
