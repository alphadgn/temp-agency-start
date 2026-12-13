/**
 * Paper strategy files from a Chief pass. This is not the holder's strategies
 * table: that table can be armed and requires a holder. Nothing here places an order.
 */
import { chiefAmendmentProblem, chiefPassFiling } from "@/domain/career-filing";

type DbError = { message: string; code?: string } | null;
type Result = { data: unknown; error: DbError };

interface Filter extends Promise<Result> {
  eq(column: string, value: string): Filter;
  neq(column: string, value: string): Filter;
}

interface Table {
  insert(values: Record<string, unknown>): { select(columns: string): Promise<Result> };
  update(values: Record<string, unknown>): Filter;
  delete(): Filter;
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
  readonly timeframeUntil?: string;
}): Promise<void> {
  const filing = chiefPassFiling(input);
  const client = await db();
  const now = new Date().toISOString();
  await client.from("think_tank_strategy_files").update({
    listing: "archive",
    archived_at: now,
    age_stamp: now,
  }).eq("listing", "current").neq("finding_key", filing.file.findingKey);
  const row = {
    finding_key: filing.file.findingKey,
    recommendation_id: input.recommendationId,
    title: filing.file.title,
    setup: filing.file.setup,
    armed: false,
    mode: "paper",
    paper_only: true,
    offered_books: "paper_and_live",
    places_orders: false,
    listing: "current",
    presented_at: now,
    timeframe_until: input.timeframeUntil ?? null,
    archived_at: null,
    age_stamp: null,
  };
  const { error } = await client.from("think_tank_strategy_files").insert(row).select("id");
  if (error?.code === "23505") {
    const updated = await client.from("think_tank_strategy_files").update(row).eq("finding_key", filing.file.findingKey);
    if (updated.error) throw new Error(updated.error.message);
    return;
  }
  if (error) throw new Error(error.message);
}

/** Chief pass offering. Paper execution stays unarmed. Both books are the presentation. */
export async function offerPassedSetup(input: {
  readonly findingKey: string;
  readonly title: string;
  readonly rationale: string;
  readonly payload: unknown;
  readonly timeframeUntil: string;
  readonly corrections: readonly { id: string; recorded: string; corrected: string; source: string }[];
}): Promise<void> {
  const client = await db();
  const { data, error } = await client.from("think_tank_recommendations").insert({
    finding_key: input.findingKey,
    kind: "qc_verdict",
    status: "filed",
    title: input.title,
    rationale: input.rationale,
    payload: input.payload ?? {},
    fail_count: 0,
    blocked_from_reentry: false,
  }).select("id");
  if (error) throw new Error(error.message);
  const recommendationId = Array.isArray(data) && data[0] && typeof data[0] === "object" && typeof (data[0] as { id?: unknown }).id === "string"
    ? (data[0] as { id: string }).id
    : "";
  await filePassedSetup({ ...input, recommendationId });
  if (input.corrections.length === 0 || !recommendationId) return;
  const note = await client.from("think_tank_recommendations").insert({
    finding_key: input.findingKey,
    kind: "recommendation",
    status: "pending",
    title: `Senior Technical Analyst 1: ${input.title}`.slice(0, 200),
    rationale: "Improvements route only to the Senior Technical Advisor.",
    payload: { route: "senior_technical_advisor", corrections: input.corrections },
    fail_count: 0,
    blocked_from_reentry: false,
  }).select("id");
  if (note.error) throw new Error(note.error.message);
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
