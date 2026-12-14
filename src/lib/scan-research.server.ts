import type { FlagSeverity } from "@/domain/flag-log";
import {
  findingKeyForAsset,
  isFindingBlockedFromThinkTank as findingBlocked,
} from "@/domain/muse-qc";

/**
 * Think Tank packets and Chief of Staff flags for the top-20 scan.
 * Service role only. A flag is an internal note: this module never reads
 * or writes a strategy, a proposal, or the kill switch.
 */

export interface PacketWrite {
  readonly run_id: string;
  readonly asset: string;
  readonly pair: string;
  readonly researcher_status: string;
  readonly fact_check_status: string;
  readonly qc_status: string;
  readonly qc_recheck_fails: number;
  readonly base_passed: boolean;
  readonly setup: boolean;
  readonly checklist: unknown;
  readonly deep_check: unknown;
  readonly indicator_readings: unknown;
  readonly setup_report: unknown;
}

export interface ScanFlag {
  readonly asset: string;
  readonly runId: string;
  readonly severity: FlagSeverity;
  readonly problems: readonly string[];
}

type Result = { data: Record<string, unknown>[] | null; count?: number | null; error: { message: string } | null };
type Filter = {
  eq(column: string, value: unknown): Filter;
  in(column: string, values: readonly unknown[]): Filter;
  order(column: string, options: { ascending: boolean }): Filter;
  limit(count: number): Filter;
  then<T>(resolve: (value: Result) => T): Promise<T>;
};
type Table = {
  select(columns: string, options?: { count: "exact" }): Filter;
  upsert(
    values: unknown,
    options: { onConflict: string; ignoreDuplicates?: boolean },
  ): Promise<Result>;
  insert(values: unknown): Promise<Result>;
};

async function db(name: string): Promise<() => Table> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return () => (supabaseAdmin as unknown as { from(table: string): Table }).from(name);
}

const OPEN_FLAG = new Set(["open", "sent_to_researcher", "revised", "failed_recheck"]);

/** Stricken finding keys. Service role only. An unreadable list fails closed. */
export async function loadBlockedFindingKeys(): Promise<Set<string>> {
  const query = await db("think_tank_recommendations");
  const { data, error, count } = await query()
    .select("finding_key", { count: "exact" })
    .eq("blocked_from_reentry", true)
    .limit(1000);
  if (error) throw new Error(error.message);
  if (typeof count !== "number" || count !== (data?.length ?? 0)) throw new Error("The stricken-finding list could not be read completely.");
  const keys = new Set<string>();
  for (const row of data ?? []) {
    const key = String(row["finding_key"] ?? "").trim();
    if (key) keys.add(key);
  }
  return keys;
}

/** True when this finding was stricken and must not re-enter the Think Tank scan. */
export async function isFindingBlockedFromThinkTank(findingKey: string): Promise<boolean> {
  const blocked = await loadBlockedFindingKeys();
  return findingBlocked(findingKey, blocked);
}

export async function readPreviousQc(
  assets: readonly string[],
): Promise<Map<string, { status: "passed" | "failed_recheck" | "retired"; recheckFails: number }>> {
  const out = new Map<
    string,
    { status: "passed" | "failed_recheck" | "retired"; recheckFails: number }
  >();
  if (!assets.length) return out;
  const query = await db("scan_research_packets");
  const { data, error } = await query()
    .select("asset,qc_status,qc_recheck_fails")
    .in("asset", assets)
    .order("created_at", { ascending: false })
    .limit(400);
  if (error) throw new Error(error.message);
  for (const row of data ?? []) {
    const asset = String(row["asset"] ?? "");
    if (!asset || out.has(asset)) continue;
    const status = String(row["qc_status"] ?? "");
    if (status !== "passed" && status !== "failed_recheck" && status !== "retired") continue;
    out.set(asset, { status, recheckFails: Number(row["qc_recheck_fails"] ?? 0) });
  }
  return out;
}

export async function readFailurePatterns(assets: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!assets.length) return out;
  const query = await db("strategy_knowledge");
  const { data, error } = await query()
    .select("coin,failure_patterns")
    .eq("venue", "kraken")
    .eq("trading_type", "spot")
    .in("coin", assets)
    .limit(100);
  if (error) throw new Error(error.message);
  for (const row of data ?? []) {
    const coin = String(row["coin"] ?? "");
    const pattern = String(row["failure_patterns"] ?? "").trim();
    if (coin && pattern) out.set(coin, pattern);
  }
  return out;
}

export async function writeScanPackets(rows: readonly PacketWrite[]): Promise<void> {
  if (!rows.length) return;
  const blocked = await loadBlockedFindingKeys();
  const admitted = rows.filter((row) => !findingBlocked(findingKeyForAsset(row.asset), blocked));
  if (!admitted.length) return;
  const query = await db("scan_research_packets");
  const { error } = await query().upsert(admitted, {
    onConflict: "run_id,asset",
    ignoreDuplicates: true,
  });
  if (error) throw new Error(error.message);
}

/** Inserts an internal flag. Skips a coin that already has an unresolved flag. */
export async function writeScanFlags(flags: readonly ScanFlag[]): Promise<void> {
  if (!flags.length) return;
  const query = await db("senior_trader_flags");
  const existing = await query().select("strategy,status").eq("venue", "kraken public").limit(500);
  if (existing.error) throw new Error(existing.error.message);
  const open = new Set(
    (existing.data ?? [])
      .filter((row) => OPEN_FLAG.has(String(row["status"] ?? "")))
      .map((row) => String(row["strategy"] ?? "")),
  );
  const blocked = await loadBlockedFindingKeys();
  const today = new Date().toISOString().slice(0, 10);
  for (const flag of flags) {
    if (findingBlocked(findingKeyForAsset(flag.asset), blocked)) continue;
    const strategy = `Top-20 scan ${flag.asset}`;
    if (open.has(strategy)) continue;
    const { error } = await query().insert({
      flag_date: today,
      trade_or_setup_id: `top20:${flag.asset}:${flag.runId}`.slice(0, 200),
      strategy,
      venue: "kraken public",
      area: "top-20 deep check",
      notes: flag.problems.join(" ").slice(0, 4000),
      severity: flag.severity,
      status: "open",
      recheck_fails: 0,
    });
    if (error && !/duplicate|unique/i.test(error.message)) throw new Error(error.message);
  }
}
