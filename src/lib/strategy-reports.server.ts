import { etDate, parseReportFlags, reportDateIsCurrent, setFlagResolved, type StrategyCheckReport, type StrategyReportFlag } from "@/domain/strategy-reports";

function textList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function toReport(row: {
  id: string;
  run_at: string;
  window_start: string;
  window_end: string;
  headline: string;
  summary: string;
  sections: unknown;
  flags: unknown;
  paper_net_usd: number;
  flag_count: number;
  status: string;
  created_at: string;
  report_date: string;
}): StrategyCheckReport {
  const status = row.status === "failed" || row.status === "superseded" ? row.status : "ready";
  return {
    id: row.id,
    runAt: row.run_at,
    windowStart: row.window_start,
    windowEnd: row.window_end,
    headline: row.headline,
    summary: row.summary,
    sections: textList(row.sections),
    flags: parseReportFlags(row.flags),
    paperNetUsd: Number(row.paper_net_usd),
    flagCount: row.flag_count,
    status,
    createdAt: row.created_at,
    reportDate: row.report_date,
  };
}

export async function listStrategyReports(): Promise<readonly StrategyCheckReport[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const today = etDate();
  const { data, error } = await supabaseAdmin
    .from("strategy_check_reports")
    .select("id,run_at,window_start,window_end,headline,summary,sections,flags,paper_net_usd,flag_count,status,created_at,report_date")
    .order("report_date", { ascending: false })
    .limit(30);
  if (error) throw new Error("Could not read strategy reports.");
  return (data ?? []).map(toReport).filter((report) => reportDateIsCurrent(report.reportDate, today));
}

export async function getStrategyReport(id: string): Promise<StrategyCheckReport | null> {
  const reports = await listStrategyReports();
  return reports.find((report) => report.id === id) ?? null;
}

export async function setStrategyReportFlag(id: string, flagId: string, resolved: boolean): Promise<{ ok: boolean; detail: string; flags: readonly StrategyReportFlag[] }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("strategy_check_reports")
    .select("flags")
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return { ok: false, detail: "Report not found.", flags: [] };
  const next = setFlagResolved(parseReportFlags(data.flags), flagId, resolved, new Date().toISOString());
  if (!next.ok) return { ok: false, detail: next.reason, flags: [] };
  const saved = await supabaseAdmin.from("strategy_check_reports").update({ flags: next.flags.map((flag) => ({ ...flag })) }).eq("id", id);
  if (saved.error) return { ok: false, detail: "Could not update the flag.", flags: [] };
  return { ok: true, detail: resolved ? "Flag resolved." : "Flag reopened.", flags: next.flags };
}
