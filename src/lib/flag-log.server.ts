import { isFlagStatus, nextFlagStatus, type FlagSeverity, type FlagStatus } from "@/domain/flag-log";

/**
 * Senior-trader flags. Service role only. Holders have no policy and no
 * route that reads this table. A flag never changes a strategy or an order.
 */

export interface FlagRow {
  readonly id: string;
  readonly flagDate: string;
  readonly tradeOrSetupId: string;
  readonly strategy: string;
  readonly venue: string;
  readonly area: string;
  readonly notes: string;
  readonly severity: FlagSeverity;
  readonly status: FlagStatus;
  readonly recheckFails: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly resolvedAt: string | null;
}

interface FlagDb {
  from(table: string): {
    select(columns: string): FlagQuery;
    update(values: Record<string, unknown>): FlagQuery;
  };
}

interface FlagQuery {
  order(column: string, opts: { ascending: boolean }): FlagQuery;
  eq(column: string, value: unknown): FlagQuery;
  then<T>(resolve: (value: { data: Record<string, unknown>[] | null; error: { message: string } | null }) => T): Promise<T>;
}

async function db(): Promise<FlagDb> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin as unknown as FlagDb;
}

function rowOf(raw: Record<string, unknown>): FlagRow | null {
  const status = String(raw["status"] ?? "");
  if (!isFlagStatus(status)) return null;
  const severity = String(raw["severity"] ?? "");
  if (severity !== "low" && severity !== "medium" && severity !== "high") return null;
  return {
    id: String(raw["id"]),
    flagDate: String(raw["flag_date"]),
    tradeOrSetupId: String(raw["trade_or_setup_id"]),
    strategy: String(raw["strategy"]),
    venue: String(raw["venue"]),
    area: String(raw["area"]),
    notes: String(raw["notes"]),
    severity,
    status,
    recheckFails: Number(raw["recheck_fails"] ?? 0),
    createdAt: String(raw["created_at"]),
    updatedAt: String(raw["updated_at"]),
    resolvedAt: raw["resolved_at"] == null ? null : String(raw["resolved_at"]),
  };
}

export async function listSeniorFlags(): Promise<FlagRow[]> {
  const query = (await db()).from("senior_trader_flags").select("id,flag_date,trade_or_setup_id,strategy,venue,area,notes,severity,status,recheck_fails,created_at,updated_at,resolved_at").order("flag_date", { ascending: false });
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []).map(rowOf).filter((row): row is FlagRow => row !== null);
}

/** Move one flag. Invalid steps leave the row unchanged and say why. */
export async function advanceSeniorFlag(id: string, to: FlagStatus): Promise<{ ok: true; status: FlagStatus; recheckFails: number } | { ok: false; detail: string }> {
  const database = await db();
  const listed = await database.from("senior_trader_flags").select("id,status,recheck_fails").eq("id", id);
  const { data, error } = await listed;
  if (error) return { ok: false, detail: error.message };
  const current = (data ?? [])[0];
  if (!current || !isFlagStatus(String(current["status"]))) return { ok: false, detail: "That flag is not on the log." };
  const next = nextFlagStatus(String(current["status"]) as FlagStatus, Number(current["recheck_fails"] ?? 0), to);
  if (!next) return { ok: false, detail: "That status change is not a step in the flag workflow." };
  const now = new Date().toISOString();
  const closed = next.status === "passed" || next.status === "retired";
  const updated = await database
    .from("senior_trader_flags")
    .update({
      status: next.status,
      recheck_fails: next.recheckFails,
      updated_at: now,
      resolved_at: closed ? now : null,
    })
    .eq("id", id);
  const result = await updated;
  if (result.error) return { ok: false, detail: result.error.message };
  return { ok: true, status: next.status, recheckFails: next.recheckFails };
}
