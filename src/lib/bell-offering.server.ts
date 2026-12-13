/**
 * Chief-pass offerings as application data. Paper and live are both unarmed
 * presentations. places_orders stays false. A newer offering archives the
 * previous current row. Nothing here places an order or edits a strategy file.
 */
import { offeringVisibility, offeringWindow, type BellSession } from "@/domain/bell-scans";
import { chiefPassFiling } from "@/domain/career-filing";
import { learningRecord, nextLearningVersion } from "@/domain/learning-records";

type DbError = { message: string; code?: string } | null;
type Result = { data: unknown; error: DbError };

interface Filter {
  eq(column: string, value: string): Filter & Promise<Result>;
  select(columns: string): Filter;
  limit(count: number): Promise<Result>;
}

interface Table {
  insert(values: Record<string, unknown> | Record<string, unknown>[]): { select(columns: string): Promise<Result> };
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
  const window = offeringWindow(session, bellAt);
  if (Date.parse(input.nowIso) >= Date.parse(window.end)) throw new Error("The offering window has ended.");
  const presentation = offeringVisibility(Date.parse(input.nowIso), window);
  const client = await db();
  await client
    .from("think_tank_offerings")
    .update({ presentation: "archive", archived_at: input.nowIso })
    .eq("finding_key", input.findingKey)
    .eq("presentation", "current");
  const { error } = await client
    .from("think_tank_offerings")
    .insert({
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
      timeframe_start: window.start,
      timeframe_end: window.end,
    })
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
  const existing = await client
    .from("learning_records")
    .select("version")
    .eq("finding_key", input.findingKey)
    .limit(50);
  const versions = Array.isArray(existing.data)
    ? existing.data.flatMap((row) => {
        if (!row || typeof row !== "object") return [];
        const version = (row as { version?: unknown }).version;
        return typeof version === "number" ? [version] : [];
      })
    : [];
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
  const updated = await client
    .from("think_tank_offerings")
    .update({
      payload: { amendment: note, at: input.nowIso, placesOrders: false, paperArmed: false, liveArmed: false },
      paper_armed: false,
      live_armed: false,
      places_orders: false,
    })
    .eq("finding_key", input.findingKey)
    .eq("presentation", "current");
  if (updated.error) throw new Error(updated.error.message);
}

export interface OfferingView {
  readonly findingKey: string;
  readonly slotKey: string;
  readonly title: string;
  readonly presentation: "current" | "archive";
  readonly offeredAt: string;
  readonly placesOrders: false;
}

export async function listBellOfferings(limit = 40): Promise<OfferingView[]> {
  const client = await db();
  const { data, error } = await client
    .from("think_tank_offerings")
    .select("finding_key,slot_key,title,presentation,offered_at,places_orders,timeframe_start,timeframe_end")
    .limit(limit);
  if (error) return [];
  const rows = Array.isArray(data) ? data : [];
  return rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const record = row as Record<string, unknown>;
    const findingKey = typeof record["finding_key"] === "string" ? record["finding_key"] : "";
    const slotKey = typeof record["slot_key"] === "string" ? record["slot_key"] : "";
    const title = typeof record["title"] === "string" ? record["title"] : "";
    const presentation = record["presentation"] === "archive" ? "archive" : offeringVisibility(Date.now(), {
      start: String(record["timeframe_start"] ?? ""), end: String(record["timeframe_end"] ?? ""),
    });
    const offeredAt = typeof record["offered_at"] === "string" ? record["offered_at"] : "";
    if (!findingKey || !slotKey || !title) return [];
    return [{ findingKey, slotKey, title, presentation, offeredAt, placesOrders: false as const }];
  });
}
