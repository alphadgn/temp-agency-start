/**
 * Paper strategy files from a Chief pass. This is not the holder's strategies
 * table: that table can be armed and requires a holder. Nothing here places an order.
 */
import { chiefAmendmentProblem, chiefPassFiling } from "@/domain/career-filing";
import { offerPresentation, rollPresentations, type OfferedPresentation, type PresentationDisposition } from "@/domain/offered-strategy";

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
  readonly recommendationId: string | null;
  readonly findingKey: string;
  readonly title: string;
  readonly rationale: string;
  readonly payload: unknown;
  readonly timeframeMinutes?: number;
  readonly bellAt?: string;
  readonly offeredAt?: string;
}): Promise<void> {
  const filing = chiefPassFiling(input);
  const client = await db();
  const row: Record<string, unknown> = {
    finding_key: filing.file.findingKey,
    title: filing.file.title,
    setup: filing.file.setup,
    armed: false,
    mode: "paper",
    paper_only: true,
  };
  if (input.recommendationId) row["recommendation_id"] = input.recommendationId;
  const { error } = await client.from("think_tank_strategy_files").insert(row).select("id");
  if (error && error.code !== "23505") throw new Error(error.message);
  const offeredAt = input.offeredAt ?? new Date().toISOString();
  await recordPresentation({
    findingKey: filing.file.findingKey,
    title: filing.file.title,
    timeframeMinutes: input.timeframeMinutes ?? 240,
    bellAt: input.bellAt ?? offeredAt,
    offeredAt,
    payload: input.payload,
  }).catch(() => undefined);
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

type PresentationRow = Record<string, unknown>;
type PresentationClient = {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): { limit(count: number): Promise<{ data: PresentationRow[] | null; error: { message: string } | null }> };
      order(column: string, options: { ascending: boolean }): { limit(count: number): Promise<{ data: PresentationRow[] | null; error: { message: string } | null }> };
    };
    insert(values: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
    update(values: Record<string, unknown>): { eq(column: string, value: string): { eq(column: string, value: string): Promise<{ error: { message: string } | null }> } };
  };
};

function cell(row: PresentationRow, key: string): unknown {
  return row[key];
}

function asDisposition(value: unknown, fallback: PresentationDisposition): PresentationDisposition {
  return value === "current" || value === "archive" || value === "historical" ? value : fallback;
}

async function presentationDb(): Promise<PresentationClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as PresentationClient;
}

async function recordPresentation(input: {
  readonly findingKey: string;
  readonly title: string;
  readonly timeframeMinutes: number;
  readonly bellAt: string;
  readonly offeredAt: string;
  readonly payload: unknown;
}): Promise<void> {
  const client = await presentationDb();
  const nowMs = Date.parse(input.offeredAt);
  const { data } = await client
    .from("strategy_presentations")
    .select("finding_key,title,timeframe_minutes,bell_slot,offered_at,disposition,archived_at")
    .eq("disposition", "current")
    .limit(20);
  const existing: OfferedPresentation[] = (data ?? []).flatMap((row) => {
    const offeredAt = typeof cell(row, "offered_at") === "string" ? String(cell(row, "offered_at")) : input.offeredAt;
    return [offerPresentation({
      findingKey: String(cell(row, "finding_key") ?? ""),
      title: String(cell(row, "title") ?? ""),
      timeframeMinutes: Number(cell(row, "timeframe_minutes") ?? input.timeframeMinutes),
      bellAt: String(cell(row, "bell_slot") ?? input.bellAt),
      offeredAt,
      nowMs,
    })];
  });
  const incoming = offerPresentation({ ...input, nowMs });
  const rolled = rollPresentations(existing, incoming, nowMs);
  for (const row of rolled) {
    if (row.findingKey === incoming.findingKey) continue;
    if (row.disposition === "current") continue;
    await client
      .from("strategy_presentations")
      .update({ disposition: row.disposition, archived_at: row.archivedAt })
      .eq("finding_key", row.findingKey)
      .eq("disposition", "current");
  }
  await client.from("strategy_presentations").insert({
    finding_key: incoming.findingKey,
    title: incoming.title,
    timeframe_minutes: incoming.timeframeMinutes,
    bell_slot: incoming.bellAt,
    disposition: incoming.disposition,
    offered_at: incoming.offeredAt,
    archived_at: null,
    armed: false,
    places_orders: false,
    paper_filed: true,
    live_presentation: true,
    payload: input.payload ?? {},
  });
}

export async function listCurrentPresentations(nowMs = Date.now()): Promise<OfferedPresentation[]> {
  const client = await presentationDb();
  const { data, error } = await client
    .from("strategy_presentations")
    .select("finding_key,title,timeframe_minutes,bell_slot,offered_at,disposition,archived_at")
    .order("offered_at", { ascending: false })
    .limit(40);
  if (error || !data) return [];
  const rows: OfferedPresentation[] = data.flatMap((row) => {
    const offeredRaw = cell(row, "offered_at");
    const offeredAt = typeof offeredRaw === "string" ? offeredRaw : "";
    if (!offeredAt) return [];
    const base = offerPresentation({
      findingKey: String(cell(row, "finding_key") ?? ""),
      title: String(cell(row, "title") ?? ""),
      timeframeMinutes: Number(cell(row, "timeframe_minutes") ?? 240),
      bellAt: String(cell(row, "bell_slot") ?? offeredAt),
      offeredAt,
      nowMs,
    });
    const stored = asDisposition(cell(row, "disposition"), base.disposition);
    const newer = stored === "current" && data.some((other) => {
      if (other === row) return false;
      return cell(other, "disposition") === "current"
        && Number(cell(other, "timeframe_minutes")) === base.timeframeMinutes
        && String(cell(other, "offered_at")) > offeredAt;
    });
    const disposition: PresentationDisposition = stored === "current"
      ? (base.disposition === "historical" ? "historical" : newer ? "archive" : "current")
      : stored;
    const archived = cell(row, "archived_at");
    return [{ ...base, disposition, archivedAt: typeof archived === "string" ? archived : null }];
  });
  return rows.filter((row) => row.disposition === "current");
}
