import {
  declaredKnowledgeTopics,
  knowledgeResearchDue,
  missingKnowledgeTopics,
  type KnowledgeTopic,
} from "@/domain/knowledge-base";

/**
 * Strategy knowledge and the 4h market snapshot. Service role only.
 * Holders have no grant. A write here never touches a strategy or an order.
 */

export interface KnowledgeRow {
  readonly id: string;
  readonly venue: string;
  readonly coin: string;
  readonly tradingType: string;
  readonly status: string;
  readonly terminology: string;
  readonly mechanics: string;
  readonly setupsThatWork: string;
  readonly failurePatterns: string;
  readonly sources: readonly { title: string; url: string; dated: string }[];
  readonly updatedAt: string;
}

export interface SnapshotWrite {
  readonly run_id: string;
  readonly asset: string;
  readonly pair: string;
  readonly price: number | null;
  readonly bid: number | null;
  readonly ask: number | null;
  readonly spread_pct: number | null;
  readonly payload: unknown;
}

type Result = { data: Record<string, unknown>[] | null; error: { message: string } | null };
type Filter = {
  eq(column: string, value: unknown): Filter;
  in(column: string, values: readonly unknown[]): Filter;
  order(column: string, options: { ascending: boolean }): Filter;
  limit(count: number): Filter;
  then<T>(resolve: (value: Result) => T): Promise<T>;
};
type Table = {
  select(columns: string): Filter;
  upsert(
    values: unknown,
    options: { onConflict: string; ignoreDuplicates?: boolean },
  ): Promise<Result>;
  update(values: Record<string, unknown>): Filter;
};

async function table(name: string): Promise<() => Table> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return () => (supabaseAdmin as unknown as { from(table: string): Table }).from(name);
}

export async function listStrategyKnowledge(): Promise<KnowledgeRow[]> {
  const query = await table("strategy_knowledge");
  const { data, error } = await query()
    .select(
      "id,venue,coin,trading_type,status,terminology,mechanics,setups_that_work,failure_patterns,sources,updated_at",
    )
    .order("venue", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map(knowledgeRow).filter((row): row is KnowledgeRow => row !== null);
}

export async function listDueStrategyKnowledge(now = Date.now()): Promise<KnowledgeRow[]> {
  const rows = await listStrategyKnowledge();
  return rows.filter((row) => knowledgeResearchDue(row.status, row.updatedAt, now));
}

export async function writeStrategyKnowledge(input: {
  id: string;
  terminology: string;
  mechanics: string;
  setupsThatWork: string;
  failurePatterns: string;
  sources: readonly { title: string; url: string; dated: string }[];
}): Promise<{ ok: true } | { ok: false; detail: string }> {
  const researched =
    [input.terminology, input.mechanics, input.setupsThatWork, input.failurePatterns].some(
      (text) => text.trim().length > 0,
    ) || input.sources.length > 0;
  const query = await table("strategy_knowledge");
  const { error } = await query()
    .update({
      terminology: input.terminology,
      mechanics: input.mechanics,
      setups_that_work: input.setupsThatWork,
      failure_patterns: input.failurePatterns,
      sources: input.sources,
      status: researched ? "researched" : "pending",
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.id);
  if (error) return { ok: false, detail: error.message };
  return { ok: true };
}

/** Inserts pending topics for the seed desks and the watchlist. Does not overwrite research. */
export async function syncKnowledgeTopics(extra: readonly KnowledgeTopic[] = []): Promise<number> {
  const query = await table("strategy_knowledge");
  const { data, error } = await query().select("venue,coin,trading_type").limit(1000);
  if (error) throw new Error(error.message);
  const existing = (data ?? []).map((row) => ({
    venue: String(row["venue"] ?? ""),
    coin: String(row["coin"] ?? ""),
    tradingType: String(row["trading_type"] ?? ""),
  }));
  const missing = missingKnowledgeTopics(existing, [...declaredKnowledgeTopics(), ...extra]);
  if (!missing.length) return 0;
  const { error: upsertError } = await query().upsert(
    missing.map((topic) => ({
      venue: topic.venue,
      coin: topic.coin,
      trading_type: topic.tradingType,
      status: "pending",
    })),
    { onConflict: "venue,coin,trading_type", ignoreDuplicates: true },
  );
  if (upsertError) throw new Error(upsertError.message);
  return missing.length;
}

/** 4h snapshot for the scan. Not the candle store. */
export async function refreshScanSnapshots(rows: readonly SnapshotWrite[]): Promise<void> {
  if (!rows.length) return;
  const query = await table("market_data_snapshots");
  const { error } = await query().upsert(rows, {
    onConflict: "run_id,asset",
    ignoreDuplicates: false,
  });
  if (error) throw new Error(error.message);
}

function knowledgeRow(raw: Record<string, unknown>): KnowledgeRow | null {
  const id = raw["id"];
  if (typeof id !== "string") return null;
  const sourcesRaw = raw["sources"];
  const sources = Array.isArray(sourcesRaw)
    ? sourcesRaw.flatMap((source) => {
        if (!source || typeof source !== "object") return [];
        const row = source as Record<string, unknown>;
        return [
          {
            title: String(row["title"] ?? ""),
            url: String(row["url"] ?? ""),
            dated: String(row["dated"] ?? ""),
          },
        ];
      })
    : [];
  return {
    id,
    venue: String(raw["venue"] ?? ""),
    coin: String(raw["coin"] ?? ""),
    tradingType: String(raw["trading_type"] ?? ""),
    status: String(raw["status"] ?? "pending"),
    terminology: String(raw["terminology"] ?? ""),
    mechanics: String(raw["mechanics"] ?? ""),
    setupsThatWork: String(raw["setups_that_work"] ?? ""),
    failurePatterns: String(raw["failure_patterns"] ?? ""),
    sources,
    updatedAt: String(raw["updated_at"] ?? ""),
  };
}
