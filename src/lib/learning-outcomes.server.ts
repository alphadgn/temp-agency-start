/**
 * Outcome learning from a finished bell cycle and from closed positions.
 * Reads are ordered. Paper and live stay apart. Nothing here places an order
 * or imports an order module.
 */
import type { ScanStageFacts } from "@/domain/bell-pipeline";
import { cycleVerdictLearningBody, closedTradeLearningBody, learningForRole, learningRecord, nextLearningVersion, type LearningRecord } from "@/domain/learning-records";
import { closedTradeIdsInWindow, personaEvidenceFromCycle } from "@/domain/persona-benchmarks";

type DbError = { message: string; code?: string } | null;
type Result = { data: unknown; error: DbError };

interface Readable {
  eq(column: string, value: string): Readable;
  order(column: string, options: { ascending: boolean }): Readable;
  limit(count: number): Promise<Result>;
}

async function db(): Promise<{
  from(table: string): {
    select(columns: string): Readable;
    insert(values: Record<string, unknown>): { select(columns: string): Promise<Result> };
  };
}> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as {
    from(table: string): {
      select(columns: string): Readable;
      insert(values: Record<string, unknown>): { select(columns: string): Promise<Result> };
    };
  };
}

function rowsOf(data: unknown): Record<string, unknown>[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((row) => (row && typeof row === "object" ? [row as Record<string, unknown>] : []));
}

export async function readLearningForRole(role: string, limit = 40): Promise<LearningRecord[]> {
  const client = await db();
  const { data, error } = await client
    .from("learning_records")
    .select("role,layer,version,body")
    .eq("role", role)
    .order("version", { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  const parsed = rowsOf(data).flatMap((row) => {
    const layer = row["layer"];
    const version = row["version"];
    const body = row["body"];
    const storedRole = row["role"];
    if ((layer !== "working" && layer !== "cycle" && layer !== "durable") || typeof version !== "number" || typeof body !== "string" || typeof storedRole !== "string") {
      return [];
    }
    return [learningRecord({ role: storedRole, layer, version, body })];
  });
  return learningForRole(parsed, role);
}

async function nextVersion(findingKey: string, role: string): Promise<number> {
  const client = await db();
  const { data, error } = await client.from("learning_records").select("version").eq("finding_key", findingKey).eq("role", role).limit(50);
  if (error) throw new Error(error.message);
  const versions = rowsOf(data).flatMap((row) => (typeof row["version"] === "number" ? [row["version"]] : []));
  return nextLearningVersion(versions);
}

async function writeLearning(findingKey: string, role: string, layer: "cycle" | "durable", body: string, at: string): Promise<void> {
  const record = learningRecord({ role, layer, version: await nextVersion(findingKey, role), body });
  if (record.changesGate) throw new Error("A learning record cannot change a deterministic gate.");
  const client = await db();
  const { error } = await client
    .from("learning_records")
    .insert({
      finding_key: findingKey,
      role: record.role,
      layer: record.layer,
      version: record.version,
      body: record.body,
      changes_gate: false,
      recorded_at: at,
    })
    .select("id");
  if (error && error.code !== "23505") throw new Error(error.message);
}

async function closedTrades(): Promise<{ readonly id: string; readonly mode: string; readonly realisedUsd: number; readonly closedAt: string }[]> {
  const client = await db();
  const { data, error } = await client
    .from("positions")
    .select("id,mode,realised_usd,closed_at")
    .eq("status", "closed")
    .order("closed_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return rowsOf(data).flatMap((row) => {
    const id = typeof row["id"] === "string" ? row["id"] : "";
    const mode = typeof row["mode"] === "string" ? row["mode"] : "";
    const closedAt = typeof row["closed_at"] === "string" ? row["closed_at"] : "";
    const realised = typeof row["realised_usd"] === "number" ? row["realised_usd"] : Number(row["realised_usd"]);
    if (!id || !mode || !closedAt || !Number.isFinite(realised)) return [];
    return [{ id, mode, realisedUsd: realised, closedAt }];
  });
}

export async function recordCycleOutcomes(input: {
  readonly slotKey: string;
  readonly at: string;
  readonly chiefPass: boolean;
  readonly facts: ScanStageFacts;
  readonly onTime: boolean;
  readonly sizingApplied: boolean;
  readonly analystReviewed: boolean;
}): Promise<void> {
  const trades = await closedTrades().catch(() => []);
  const tradeBody = closedTradeLearningBody(trades);
  const { recordPersonaEvidence } = await import("@/lib/persona-benchmarks.server");
  await recordPersonaEvidence(
    personaEvidenceFromCycle(
      {
        researchRan: input.facts.researchRan,
        setupCleared: input.facts.cleared.length > 0,
        sizingApplied: input.sizingApplied,
        chiefPassed: input.chiefPass,
        onTime: input.onTime,
        factRan: input.facts.factChecked > 0,
        analystReviewed: input.analystReviewed,
        qcRan: input.facts.qcChecked > 0,
        closedTradeIds: closedTradeIdsInWindow(trades, input.slotKey, input.at),
      },
      input.at,
      input.slotKey,
    ),
    `Cycle ${input.slotKey}`,
  );
  await writeLearning(
    `cycle:${input.slotKey}`,
    "chief_of_staff",
    "cycle",
    cycleVerdictLearningBody({
      slotKey: input.slotKey,
      chiefPass: input.chiefPass,
      cleared: input.facts.cleared.length,
      qcFailed: input.facts.qcFailed,
    }),
    input.at,
  );
  if (tradeBody) {
    await writeLearning(`closed-trades:${input.slotKey}`, "chief_of_staff", "durable", tradeBody, input.at);
  }
}
