/**
 * Writes learning records. Service role only. Does not import a venue order,
 * credential, or trading-state module, and does not place an order.
 */
import { learningFromClosedTrade, learningFromCycle, type LearningRecord, type LearningRole } from "@/domain/learning-memory";

type InsertResult = { error: { message: string; code?: string } | null };

async function insert(row: LearningRecord): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as {
    from(table: string): { insert(values: Record<string, unknown>): Promise<InsertResult> };
  };
  const { error } = await db.from("learning_records").insert({
    role: row.role,
    layer: row.layer,
    version: row.version,
    kind: row.kind,
    body: row.body,
    source_ref: row.sourceRef,
    recorded_at: row.at,
  });
  if (error && error.code !== "23505") throw new Error(error.message);
}

export async function recordCycleLearning(input: { slot: string; passed: number; failed: number; at: string }): Promise<void> {
  await insert(learningFromCycle({ ...input, priorVersions: 0 }));
}

export async function recordClosedTradeLearning(input: {
  role: LearningRole;
  tradeId: string;
  closed: boolean;
  outcome: string;
  at: string;
}): Promise<boolean> {
  const row = learningFromClosedTrade({ ...input, priorVersions: 0 });
  if (!row) return false;
  await insert(row);
  return true;
}
