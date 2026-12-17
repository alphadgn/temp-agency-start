/**
 * Chief-pass offerings as application data. Paper and live are both unarmed
 * presentations. places_orders stays false. A new bell archives every prior
 * current offering. Nothing here places an order or edits a strategy file.
 */
import { filedOfferingWindow, offeringAgeStamp, offeringVisibility, presentOffering, type BellSession } from "@/domain/bell-scans";
import { chiefPassFiling } from "@/domain/career-filing";
import { mergeOfferingAmendment } from "@/domain/bell-pipeline";
import { learningRecord, nextLearningVersion } from "@/domain/learning-records";

type DbError = { message: string; code?: string } | null;
type Result = { data: unknown; error: DbError };

interface Filter {
  eq(column: string, value: string): Filter & Promise<Result>;
  select(columns: string): Filter;
  order(column: string, options: { ascending: boolean }): Filter;
  limit(count: number): Promise<Result>;
}

interface Table {
  insert(values: Record<string, unknown> | Record<string, unknown>[]): { select(columns: string): Promise<Result> };
  upsert(
    values: Record<string, unknown>,
    options: { onConflict: string; ignoreDuplicates: boolean },
  ): { select(columns: string): Promise<Result> };
  update(values: Record<string, unknown>): Filter;
  select(columns: string): Filter;
}

async function db(): Promise<{ from(table: string): Table }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as { from(table: string): Table };
}

function sessionOf(slotKey: string): BellSession {
  return slotKey.startsWith("new_york@") ? "new_york" : "london";
}

function bellAtOf(slotKey: string): string {
  const at = slotKey.slice(slotKey.indexOf("@") + 1);
  return at || new Date(0).toISOString();
}

function rowsOf(data: unknown): Record<string, unknown>[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((row) => (row && typeof row === "object" ? [row as Record<string, unknown>] : []));
}

export async function recordBellOffering(input: {
  readonly findingKey: string;
  readonly slotKey: string;
  readonly title: string;
  readonly rationale: string;
  readonly payload: unknown;
  readonly nowIso: string;
}): Promise<void> {
  const { loadBlockedFindingKeys } = await import("@/lib/scan-research.server");
  if ((await loadBlockedFindingKeys()).has(input.findingKey)) throw new Error("A stricken finding cannot be offered again.");
  const filing = chiefPassFiling(input);
  const session = sessionOf(input.slotKey);
  const bellAt = bellAtOf(input.slotKey);
  const window = filedOfferingWindow(input.nowIso, session, bellAt);
  if (Date.parse(input.nowIso) >= Date.parse(window.end)) throw new Error("The offering window has ended.");
  const presentation = offeringVisibility(Date.parse(input.nowIso), window);
  const client = await db();
  const prior = await client
    .from("think_tank_offerings")
    .select("id,slot_key,offered_at")
    .eq("presentation", "current")
    .limit(200);
  if (prior.error) throw new Error(prior.error.message);
  for (const row of rowsOf(prior.data)) {
    const id = typeof row["id"] === "string" ? row["id"] : "";
    const slotKey = typeof row["slot_key"] === "string" ? row["slot_key"] : "";
    const offeredAt = typeof row["offered_at"] === "string" ? row["offered_at"] : input.nowIso;
    if (!id || slotKey === input.slotKey) continue;
    const archived = await client
      .from("think_tank_offerings")
      .update({
        presentation: "archive",
        archived_at: input.nowIso,
        age_stamp: offeringAgeStamp(offeredAt, input.nowIso),
      })
      .eq("id", id);
    if (archived.error) throw new Error(archived.error.message);
  }
  const { error } = await client
    .from("think_tank_offerings")
    .upsert({
      finding_key: input.findingKey,
      slot_key: input.slotKey,
      session,
      title: input.title,
      payload: {
        rationale: input.rationale,
        payload: input.payload,
        presentations: filing.presentations,
        waitsOnAnalyst: filing.waitsOnAnalyst,
        waitsOnAdvisor: filing.waitsOnAdvisor,
        gatesBell: filing.gatesBell,
      },
      paper_armed: false,
      live_armed: false,
      places_orders: false,
      presentation,
      offered_at: input.nowIso,
      archived_at: presentation === "archive" ? input.nowIso : null,
      age_stamp: presentation === "archive" ? offeringAgeStamp(input.nowIso, input.nowIso) : null,
      timeframe_start: window.start,
      timeframe_end: window.end,
    }, { onConflict: "finding_key,slot_key", ignoreDuplicates: true })
    .select("id");
  if (error && error.code !== "23505") throw new Error(error.message);
}

export async function applyRuntimeAmendment(input: {
  readonly findingKey: string;
  readonly note: string;
  readonly nowIso: string;
  readonly role: string;
}): Promise<void> {
  const note = input.note.trim();
  if (!note) throw new Error("The amendment note is missing.");
  const client = await db();
  const existing = await client.from("learning_records").select("version").eq("finding_key", input.findingKey).limit(50);
  if (existing.error) throw new Error(existing.error.message);
  const versions = rowsOf(existing.data).flatMap((row) => (typeof row["version"] === "number" ? [row["version"]] : []));
  const record = learningRecord({
    role: input.role,
    layer: "durable",
    version: nextLearningVersion(versions),
    body: note,
  });
  if (record.changesGate) throw new Error("A learning record cannot change a deterministic gate.");
  const learned = await client
    .from("learning_records")
    .insert({
      finding_key: input.findingKey,
      role: record.role,
      layer: record.layer,
      version: record.version,
      body: record.body,
      changes_gate: false,
      recorded_at: input.nowIso,
    })
    .select("id");
  if (learned.error) throw new Error(learned.error.message);
  const current = await client
    .from("think_tank_offerings")
    .select("id,payload")
    .eq("finding_key", input.findingKey)
    .eq("presentation", "current")
    .limit(20);
  if (current.error) throw new Error(current.error.message);
  for (const row of rowsOf(current.data)) {
    const id = typeof row["id"] === "string" ? row["id"] : "";
    if (!id) continue;
    const payload = mergeOfferingAmendment(row["payload"], {
      version: record.version,
      note,
      at: input.nowIso,
      role: input.role,
    });
    const updated = await client
      .from("think_tank_offerings")
      .update({
        payload,
        paper_armed: false,
        live_armed: false,
        places_orders: false,
      })
      .eq("id", id);
    if (updated.error) throw new Error(updated.error.message);
  }
}

export interface OfferingView {
  readonly findingKey: string;
  readonly slotKey: string;
  readonly title: string;
  readonly presentation: "current" | "archive";
  readonly offeredAt: string;
  readonly placesOrders: false;
  readonly ageStamp: string | null;
}

export async function listBellOfferings(limit = 40, now = Date.now()): Promise<OfferingView[]> {
  const client = await db();
  const { data, error } = await client
    .from("think_tank_offerings")
    .select("finding_key,slot_key,title,presentation,offered_at,places_orders,timeframe_end,archived_at,age_stamp")
    .order("offered_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return rowsOf(data).flatMap((record) => {
    const findingKey = typeof record["finding_key"] === "string" ? record["finding_key"] : "";
    const slotKey = typeof record["slot_key"] === "string" ? record["slot_key"] : "";
    const title = typeof record["title"] === "string" ? record["title"] : "";
    const offeredAt = typeof record["offered_at"] === "string" ? record["offered_at"] : "";
    const timeframeEnd = typeof record["timeframe_end"] === "string" ? record["timeframe_end"] : "";
    const archivedAt = typeof record["archived_at"] === "string" ? record["archived_at"] : null;
    const storedStamp = typeof record["age_stamp"] === "string" ? record["age_stamp"] : null;
    if (!findingKey || !slotKey || !title) return [];
    const shown = presentOffering(
      {
        presentation: record["presentation"] === "archive" ? "archive" : "current",
        offeredAt,
        timeframeEnd,
        archivedAt,
        ageStamp: storedStamp,
      },
      now,
    );
    return [{ findingKey, slotKey, title, presentation: shown.presentation, offeredAt, placesOrders: false as const, ageStamp: shown.ageStamp }];
  });
}
