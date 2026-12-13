/**
 * Writes learning records and persona evidence from cycle verdicts and closed
 * trades. Reads only. Does not place an order or change a gate.
 */
import { learningFromClosedTrade, learningFromCycle, type LearningRecord } from "@/domain/learning-memory";
import { personaEvidence, type PersonaEvidence } from "@/domain/persona-benchmark";

type Row = Record<string, unknown>;
type Client = {
  from(table: string): {
    insert(values: Record<string, unknown> | Record<string, unknown>[]): Promise<{ error: { message: string } | null }>;
    select(columns: string): {
      not(column: string, op: string, value: null): { limit(count: number): Promise<{ data: Row[] | null; error: { message: string } | null }> };
      order(column: string, options: { ascending: boolean }): { limit(count: number): Promise<{ data: Row[] | null; error: { message: string } | null }> };
    };
  };
};

async function db(): Promise<Client> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as Client;
}

export async function recordCycleLearning(input: { readonly slot: string; readonly at: string; readonly passed: boolean }): Promise<void> {
  const cycle = learningFromCycle({
    id: `${input.slot}:cycle`,
    role: "chief_of_staff",
    body: input.passed
      ? `Cycle ${input.slot} finished with a Chief pass. The setup was filed as paper and shown as the current live strategy.`
      : `Cycle ${input.slot} finished without a pass.`,
    at: input.at,
  });
  const evidence = [
    personaEvidence({ axis: "A1", atMs: Date.parse(input.at), source: "cycle_verdict" }),
    personaEvidence({ axis: "A6", atMs: Date.parse(input.at), source: "cycle_verdict" }),
  ].filter((row): row is PersonaEvidence => row !== null);
  await writeLearning(cycle, evidence);
  await recordClosedTradeLearning().catch(() => undefined);
}

async function recordClosedTradeLearning(): Promise<void> {
  const client = await db();
  const { data, error } = await client.from("account_trades").select("id,closed_at").not("closed_at", "is", null).limit(50);
  if (error || !data) return;
  for (const row of data) {
    const at = typeof row["closed_at"] === "string" ? row["closed_at"] : "";
    const id = typeof row["id"] === "string" ? row["id"] : "";
    if (!at || !id) continue;
    const record = learningFromClosedTrade({
      id: `closed:${id}`,
      role: "researcher",
      body: `Closed trade ${id} at ${at}. Outcome learning only. Trade counting for promotion is unchanged.`,
      at,
    });
    const evidence = personaEvidence({ axis: "A8", atMs: Date.parse(at), source: "closed_trade" });
    await writeLearning(record, evidence ? [evidence] : []);
  }
}

async function writeLearning(record: LearningRecord | null, evidence: readonly PersonaEvidence[]): Promise<void> {
  const client = await db();
  if (record) {
    await client.from("learning_records").insert({
      id: record.id,
      role: record.role,
      layer: record.layer,
      version: record.version,
      body: record.body,
      source: record.source,
      supersedes: record.supersedes,
      recorded_at: record.at,
    });
  }
  if (evidence.length) {
    await client.from("persona_benchmark_evidence").insert(
      evidence.map((row) => ({
        axis: row.axis,
        source: row.source,
        observed_at: new Date(row.atMs).toISOString(),
      })),
    );
  }
}

export async function readPersonaEvidence(): Promise<PersonaEvidence[]> {
  const client = await db();
  const { data, error } = await client
    .from("persona_benchmark_evidence")
    .select("axis,source,observed_at")
    .order("observed_at", { ascending: false })
    .limit(500);
  if (error || !data) return [];
  return data.flatMap((row) => {
    const at = typeof row["observed_at"] === "string" ? Date.parse(row["observed_at"]) : NaN;
    const item = personaEvidence({
      axis: typeof row["axis"] === "string" ? row["axis"] : "",
      atMs: at,
      source: typeof row["source"] === "string" ? row["source"] : "",
    });
    return item ? [item] : [];
  });
}
