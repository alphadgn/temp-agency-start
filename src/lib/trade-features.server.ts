import type { EntryFeatures, ExitOutcome } from "@/domain/trade-features";

/**
 * Writes the indicator snapshot of every entry and every exit to
 * `trade_features` (server only; holders can only read their own rows).
 * Best effort: a failed snapshot is logged to system_events and never blocks
 * or undoes a trade.
 */
async function insert(row: Record<string, unknown>): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("trade_features").upsert(row as never, { onConflict: "position_id,phase,seq", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  } catch (e) {
    try {
      const { logSystemEvent } = await import("@/lib/admin.server");
      await logSystemEvent("trade_features", false, `snapshot not stored: ${e instanceof Error ? e.message : "error"}`);
    } catch {
      /* logging itself failed: the trade still stands */
    }
  }
}

export async function recordEntryFeatures(args: {
  userId: string;
  positionId: string;
  strategyId: string | null;
  tempId: number;
  venue: string;
  mode: string;
  pair: string;
  side: "long" | "short";
  features: EntryFeatures;
  params: unknown;
}): Promise<void> {
  await insert({
    user_id: args.userId,
    position_id: args.positionId,
    strategy_id: args.strategyId,
    temp_id: args.tempId,
    venue: args.venue,
    mode: args.mode,
    pair: args.pair,
    side: args.side,
    phase: "entry",
    seq: 0,
    features: args.features,
    params: args.params ?? null,
  });
}

export async function recordExitFeatures(args: {
  userId: string;
  positionId: string;
  strategyId: string | null;
  tempId: number;
  venue: string;
  mode: string;
  pair: string;
  side: "long" | "short";
  seq: number;
  features: Record<string, unknown>;
  outcome: ExitOutcome;
}): Promise<void> {
  await insert({
    user_id: args.userId,
    position_id: args.positionId,
    strategy_id: args.strategyId,
    temp_id: args.tempId,
    venue: args.venue,
    mode: args.mode,
    pair: args.pair,
    side: args.side,
    phase: "exit",
    seq: args.seq,
    features: args.features,
    outcome: args.outcome,
  });
}
