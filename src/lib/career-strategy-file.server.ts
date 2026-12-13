/**
 * Paper strategy files from a Chief pass. This is not the holder's strategies
 * table: that table can be armed and requires a holder. Nothing here places an order.
 */
import { chiefAmendmentProblem, chiefPassFiling } from "@/domain/career-filing";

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
}): Promise<void> {
  const filing = chiefPassFiling(input);
  const client = await db();
  const { error } = await client.from("think_tank_strategy_files").insert({
    finding_key: filing.file.findingKey,
    recommendation_id: input.recommendationId,
    title: filing.file.title,
    setup: filing.file.setup,
    armed: false,
    mode: "paper",
    paper_only: true,
  }).select("id");
  if (error && error.code !== "23505") throw new Error(error.message);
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
  const { applyRuntimeAmendment } = await import("@/lib/bell-offering.server");
  await applyRuntimeAmendment({
    findingKey: input.findingKey,
    note: input.note,
    nowIso: input.nowIso,
    role: "chief_of_staff",
  });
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
