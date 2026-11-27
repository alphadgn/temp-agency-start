/**
 * Super-admin daily strategy check reports. Pure shapes and flag edits.
 * The table is server-only. A flag never places an order or pauses a strategy.
 */

export const REPORT_STATUSES = ["ready", "failed", "superseded"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export interface StrategyReportFlag {
  readonly id: string;
  readonly title: string;
  readonly severity: "low" | "medium" | "high";
  readonly symbol: string;
  readonly detail: string;
  readonly resolved: boolean;
  readonly resolvedAt: string | null;
}

export interface StrategyCheckReport {
  readonly id: string;
  readonly runAt: string;
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly headline: string;
  readonly summary: string;
  readonly sections: readonly string[];
  readonly flags: readonly StrategyReportFlag[];
  readonly paperNetUsd: number;
  readonly flagCount: number;
  readonly status: ReportStatus;
  readonly createdAt: string;
  readonly reportDate: string;
}

const SEVERITIES = new Set(["low", "medium", "high"]);

export function parseReportFlags(raw: unknown): StrategyReportFlag[] {
  if (!Array.isArray(raw)) return [];
  const flags: StrategyReportFlag[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const id = typeof row["id"] === "string" ? row["id"] : "";
    const title = typeof row["title"] === "string" ? row["title"] : "";
    const severity = typeof row["severity"] === "string" && SEVERITIES.has(row["severity"]) ? row["severity"] as StrategyReportFlag["severity"] : "low";
    if (!id || !title) continue;
    flags.push({
      id,
      title,
      severity,
      symbol: typeof row["symbol"] === "string" ? row["symbol"] : "",
      detail: typeof row["detail"] === "string" ? row["detail"] : "",
      resolved: row["resolved"] === true,
      resolvedAt: typeof row["resolvedAt"] === "string" ? row["resolvedAt"] : null,
    });
  }
  return flags;
}

export function setFlagResolved(
  flags: readonly StrategyReportFlag[],
  flagId: string,
  resolved: boolean,
  at: string,
): { readonly ok: true; readonly flags: readonly StrategyReportFlag[] } | { readonly ok: false; readonly reason: string } {
  const match = flags.some((flag) => flag.id === flagId);
  if (!match) return { ok: false, reason: "That flag is not in this report." };
  return {
    ok: true,
    flags: flags.map((flag) => flag.id === flagId ? { ...flag, resolved, resolvedAt: resolved ? at : null } : flag),
  };
}

/** Report dates are America/New_York calendar dates. Older than 30 days drops out of the history. */
export function reportDateIsCurrent(reportDate: string, todayEt: string): boolean {
  const report = Date.parse(`${reportDate}T00:00:00Z`);
  const today = Date.parse(`${todayEt}T00:00:00Z`);
  if (!Number.isFinite(report) || !Number.isFinite(today)) return false;
  const ageDays = (today - report) / 86_400_000;
  return ageDays >= 0 && ageDays <= 30;
}

export function etDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
