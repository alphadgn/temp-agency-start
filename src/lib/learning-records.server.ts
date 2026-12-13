/**
 * Append-only learning records. Reads closed trades and writes cycle verdicts.
 * It does not place, approve, or cancel an order.
 */
import { learningFromClosedTrade, learningFromCycle, type LearningRecord } from "@/domain/learning-records";

type Result = { data: Record<string, unknown>[] | null; error: { message: string } | null };

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as {
    from(table: string): {
      insert(values: Record<string, unknown>): Promise<{ error: { message: string; code?: string } | null }>;
      select(columns: string): {
        order(column: string, options: { ascending: boolean }): { limit(count: number): Promise<{ data: Record<string, unknown>[] | null; error: { message: string } | null }> };
        eq(column: string, value: string): {
          order(column: string, options: { ascending: boolean }): { limit(count: number): Promise<{ data: Record<string, unknown>[] | null; error: { message: string } | null }> };
        };
      };
    };
  };
}

export async function recordCycleLearning(input: {
  readonly cycleId: string;
  readonly passed: number;
  readonly failed: number;
  readonly at: string;
}): Promise<void> {
  const record = learningFromCycle({ ...input, version: 1 });
  if (!record) return;
  const db = await admin();
  const { error } = await db.from("learning_records").insert({
    role: record.role,
    layer: record.layer,
    version: record.version,
    source: record.source,
    source_id: record.sourceId,
    body: record.body,
    created_at: record.createdAt,
  });
  if (error && error.code !== "23505") throw new Error(error.message);
  await recordRecentClosedTrades(input.at);
}

async function recordRecentClosedTrades(nowIso: string): Promise<void> {
  const db = await admin();
  const since = Date.parse(nowIso) - 24 * 60 * 60 * 1000;
  const { data, error } = await db
    .from("positions")
    .select("id,updated_at,realised_usd,mode,status")
    .eq("status", "closed")
    .order("updated_at", { ascending: false })
    .limit(50);
  if (error || !data) return;
  for (const row of data) {
    const id = typeof row["id"] === "string" ? row["id"] : "";
    const closedAt = typeof row["updated_at"] === "string" ? row["updated_at"] : "";
    if (Date.parse(closedAt) < since) continue;
    const mode = row["mode"] === "live" ? "live" : row["mode"] === "paper" ? "paper" : null;
    const realised = typeof row["realised_usd"] === "number" ? row["realised_usd"] : null;
    if (!id || !closedAt || !mode) continue;
    const record = learningFromClosedTrade({ id, closedAt, realisedUsd: realised, mode }, "researcher", 1, nowIso);
    if (!record) continue;
    const inserted = await db.from("learning_records").insert({
      role: record.role,
      layer: record.layer,
      version: record.version,
      source: record.source,
      source_id: record.sourceId,
      body: record.body,
      created_at: record.createdAt,
    });
    if (inserted.error && inserted.error.code !== "23505") return;
  }
}

export async function listLearningRecords(limit = 50): Promise<LearningRecord[]> {
  const db = await admin();
  const { data, error } = await db
    .from("learning_records")
    .select("id,role,layer,version,source,source_id,body,created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []).flatMap((row) => {
    const role = row["role"];
    const layer = row["layer"];
    const source = row["source"];
    if (
      role !== "researcher" &&
      role !== "fact_checker" &&
      role !== "qc" &&
      role !== "chief_of_staff" &&
      role !== "senior_technical_analyst_1" &&
      role !== "senior_technical_advisor"
    ) return [];
    if (layer !== "working" && layer !== "episodic" && layer !== "semantic") return [];
    if (source !== "closed_trade" && source !== "cycle_verdict") return [];
    return [{
      id: String(row["id"] ?? ""),
      role,
      layer,
      version: Number(row["version"] ?? 1),
      source,
      sourceId: String(row["source_id"] ?? ""),
      body: String(row["body"] ?? ""),
      createdAt: String(row["created_at"] ?? ""),
    }];
  });
}
