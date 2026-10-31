/**
 * Post-only limit entries past their cancel-after time (src/domain/maker-orders.ts).
 * Unfilled: cancelled at Kraken and logged as "missed", nothing bought.
 * Partly filled: the rest is cancelled; the filled part stays on the row and
 * the normal Kraken reconciliation records it (a cancelled order with a fill
 * becomes "filled" at the executed size). Only rows the desk wrote with
 * entry_order = "limit_post_only" ever reach here, so a strategy that never
 * asked for a maker entry is untouched. Cancel only: never sells.
 */

import { limitExpiry } from "@/domain/maker-orders";

export interface MakerExpiryDeps {
  cancel(txid: string): Promise<void>;
  query(txid: string): Promise<{ status: string; volumeExecuted: number; volume: number } | null>;
  markMissed(id: string, detail: string): Promise<void>;
  record(row: Record<string, unknown>, type: "cancelled", detail: string): Promise<void>;
  now(): number;
}

export async function expireMakerEntriesWith(rows: readonly Record<string, unknown>[], deps: MakerExpiryDeps): Promise<{ missedIds: string[]; notes: string[] }> {
  const missedIds: string[] = [];
  const notes: string[] = [];
  for (const row of rows) {
    const id = String(row["id"]);
    const txid = (row["venue_order_id"] ?? row["order_id"]) as string | null;
    const cancelAt = Date.parse(String(row["cancel_after_at"]));
    if (!txid || !Number.isFinite(cancelAt)) continue;
    const bars = Math.max(1, Math.round(Number(row["cancel_after_ms"] ?? 0) / 60_000)) || 1;
    const before = await deps.query(txid).catch(() => null);
    if (!before) {
      notes.push(`${id.slice(0, 8)}: the limit's state could not be read; the cancel waits for the next pass.`);
      continue;
    }
    const step = limitExpiry({ now: deps.now(), cancelAt, volume: Number(row["size"] ?? before.volume), executed: before.volumeExecuted, bars: barsOf(row) ?? bars });
    if (step.kind === "resting" || step.kind === "filled") continue;
    try {
      await deps.cancel(txid);
    } catch (e) {
      // Already closed at Kraken is fine: the reconciliation reads its final state.
      const msg = e instanceof Error ? e.message : String(e);
      if (!/unknown order/i.test(msg)) {
        notes.push(`${id.slice(0, 8)}: the unfilled limit could not be cancelled (${msg.slice(0, 120)}); retried next pass.`);
        continue;
      }
    }
    // Re-read: a fill can land between the read and the cancel.
    const after = await deps.query(txid).catch(() => null);
    const executed = after?.volumeExecuted ?? before.volumeExecuted;
    if (executed > 0) {
      await deps.record(row, "cancelled", `partly filled (${executed} of ${row["size"]}); the rest of the limit was cancelled after the cancel-after time and the filled part is the position`);
      notes.push(`${id.slice(0, 8)}: post-only limit partly filled (${executed}); rest cancelled.`);
      continue;
    }
    const detail = step.kind === "missed" ? step.detail : "missed: the limit was not filled in time, so it was cancelled and nothing was bought";
    await deps.markMissed(id, detail);
    await deps.record(row, "cancelled", detail);
    missedIds.push(id);
    notes.push(`${id.slice(0, 8)}: post-only limit missed; cancelled, nothing bought.`);
  }
  return { missedIds, notes };
}

function barsOf(row: Record<string, unknown>): number | null {
  const v = row["cancel_after_bars"];
  return typeof v === "number" && v > 0 ? v : null;
}

export async function expireMakerEntries(userId: string, rows: readonly Record<string, unknown>[]): Promise<{ missedIds: string[]; notes: string[] }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { loadKraken } = await import("@/lib/kraken-credentials.server");
  const { cancelOrderById, queryOrder } = await import("@/lib/kraken.server");
  const { ledgerRow, proposalEvent } = await import("@/lib/proposals.server");
  const account = await loadKraken(userId);
  if (!account?.key) return { missedIds: [], notes: ["Kraken is not connected: post-only limits past their time could not be cancelled."] };
  const key = account.key;
  return expireMakerEntriesWith(rows, {
    cancel: (txid) => cancelOrderById(txid, key),
    query: async (txid) => {
      const o = await queryOrder(txid, key);
      return o ? { status: o.status, volumeExecuted: o.volumeExecuted, volume: o.volume } : null;
    },
    markMissed: async (id, detail) => {
      await supabaseAdmin.from("proposals").update({ state: "missed", error: detail, venue_status: "canceled", last_reconciled_at: new Date().toISOString() }).eq("id", id).eq("user_id", userId);
    },
    record: async (row, type, detail) => {
      await supabaseAdmin.from("employment_events").insert(
        ledgerRow({
          userId,
          event: proposalEvent({
            type,
            at: Date.now(),
            tempId: row["temp_id"] as number,
            proposalId: String(row["id"]),
            market: String(row["question"] ?? ""),
            conditionId: null,
            outcome: null,
            limitCents: Number(row["limit_cents"] ?? 0),
            shares: Number(row["size"] ?? 0),
            modelCents: (row["model_cents"] as number | null) ?? null,
            venueCents: (row["venue_cents"] as number | null) ?? null,
            edgePoints: (row["edge_points"] as number | null) ?? null,
            edgeFloorPoints: null,
            strategyId: (row["strategy_id"] as string | null) ?? null,
            ruleIndex: (row["rule_index"] as number | null) ?? null,
            detail,
          }),
        }),
      );
    },
    now: () => Date.now(),
  });
}
