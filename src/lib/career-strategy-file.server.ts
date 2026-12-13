/**
 * Paper strategy files from a Chief pass. This is not the holder's strategies
 * table: that table can be armed and requires a holder. Nothing here places an order.
 */
import { chiefAmendmentProblem, chiefPassFiling } from "@/domain/career-filing";
import { offerPlacement } from "@/domain/pipeline-run";

type DbError = { message: string; code?: string } | null;
type Result = { data: unknown; error: DbError };

interface Table {
  insert(values: Record<string, unknown>): { select(columns: string): Promise<Result> };
  update(values: Record<string, unknown>): { eq(column: string, value: string): Promise<Result> };
  delete(): { eq(column: string, value: string): { eq(column: string, value: string): Promise<Result> } };
  select(columns: string): { order(column: string, options: { ascending: boolean }): { limit(count: number): Promise<Result> } };
}

async function db(): Promise<{ from(table: string): Table }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as { from(table: string): Table };
}

export async function filePassedSetup(input: {
  readonly recommendationId: string;
  readonly findingKey: string;
  readonly title: string;
  readonly rationale: string;
  readonly payload: unknown;
  readonly timeframe?: string;
  readonly bell?: string | null;
  readonly nowIso?: string;
}): Promise<void> {
  const filing = chiefPassFiling(input);
  const client = await db();
  const { error } = await client.from("think_tank_strategy_files").insert({
    finding_key: filing.file.findingKey,
    recommendation_id: input.recommendationId || null,
    title: filing.file.title,
    setup: { ...filing.file.setup, timeframe: input.timeframe ?? "4h", bell: input.bell ?? null },
    armed: false,
    mode: "paper",
    paper_only: true,
    offer_paper: true,
    offer_live: true,
    presentation: "current",
    timeframe: input.timeframe ?? "4h",
    bell: input.bell ?? null,
    presented_at: input.nowIso ?? new Date().toISOString(),
  }).select("id");
  if (error && error.code !== "23505") throw new Error(error.message);
  await retireSupersededOfferings(input.nowIso ?? new Date().toISOString(), filing.file.findingKey).catch(() => undefined);
}

/** The new filing stays current. An older filing moves to the archive, or to history once its timeframe has passed. */
async function retireSupersededOfferings(nowIso: string, keepFindingKey: string): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const client = supabaseAdmin as unknown as {
    from(table: string): {
      select(columns: string): {
        in(column: string, values: readonly string[]): Promise<{ data: Record<string, unknown>[] | null; error: { message: string } | null }>;
      };
      update(values: Record<string, unknown>): {
        eq(column: string, value: string): Promise<{ error: { message: string } | null }>;
      };
    };
  };
  const { data, error } = await client
    .from("think_tank_strategy_files")
    .select("finding_key,presented_at,timeframe,presentation")
    .in("presentation", ["current", "archive"]);
  if (error || !data) return;
  const nowMs = Date.parse(nowIso);
  for (const row of data) {
    const key = typeof row["finding_key"] === "string" ? row["finding_key"] : "";
    if (!key || key === keepFindingKey) continue;
    const presented = Date.parse(typeof row["presented_at"] === "string" ? row["presented_at"] : "");
    const next = offerPlacement({
      presentedAtMs: Number.isFinite(presented) ? presented : nowMs,
      nowMs,
      timeframe: typeof row["timeframe"] === "string" ? row["timeframe"] : "4h",
      superseded: true,
    });
    if (next === row["presentation"]) continue;
    await client.from("think_tank_strategy_files").update({
      presentation: next,
      archived_at: nowIso,
    }).eq("finding_key", key);
  }
}

export async function closeMuseReviewCopy(findingKey: string): Promise<void> {
  const client = await db();
  const { error } = await client.from("think_tank_recommendations").delete().eq("finding_key", findingKey).eq("status", "muse_review");
  if (error) throw new Error(error.message);
}

export async function amendFiledStrategy(input: { readonly findingKey: string; readonly note: string; readonly nowIso: string }): Promise<void> {
  const problem = chiefAmendmentProblem({ armed: false, mode: "paper", paperOnly: true, note: input.note });
  if (problem) throw new Error(problem);
  const client = await db();
  const { error } = await client.from("think_tank_strategy_files").update({
    amendment: { note: input.note.trim(), at: input.nowIso, armed: false, mode: "paper", paperOnly: true },
    amended_at: input.nowIso,
    armed: false,
    mode: "paper",
    paper_only: true,
  }).eq("finding_key", input.findingKey);
  if (error) throw new Error(error.message);
}

export interface StrategyFileRow {
  readonly id: string;
  readonly findingKey: string;
  readonly title: string;
  readonly armed: false;
  readonly mode: "paper";
  readonly paperOnly: true;
  readonly amendmentNote: string | null;
  readonly amendedAt: string | null;
}

function amendmentNote(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const note = (value as { note?: unknown }).note;
  return typeof note === "string" ? note : null;
}

export async function listStrategyFiles(limit = 50): Promise<StrategyFileRow[]> {
  const client = await db();
  const { data, error } = await client.from("think_tank_strategy_files").select("id,finding_key,title,armed,mode,paper_only,amendment,amended_at").order("created_at", { ascending: false }).limit(limit);
  if (error) throw new Error(error.message);
  const rows = Array.isArray(data) ? data : [];
  return rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const record = row as Record<string, unknown>;
    const id = typeof record["id"] === "string" ? record["id"] : "";
    const findingKey = typeof record["finding_key"] === "string" ? record["finding_key"] : "";
    const title = typeof record["title"] === "string" ? record["title"] : "";
    if (!id || !findingKey || !title) return [];
    return [{
      id,
      findingKey,
      title,
      armed: false as const,
      mode: "paper" as const,
      paperOnly: true as const,
      amendmentNote: amendmentNote(record["amendment"]),
      amendedAt: typeof record["amended_at"] === "string" ? record["amended_at"] : null,
    }];
  });
}
