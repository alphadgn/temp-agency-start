import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { adminResolveStrategyFlag, adminStrategyReports } from "@/lib/strategy-reports.functions";
import { cn } from "@/lib/utils";

const money = (value: number) =>
  `${value < 0 ? "-" : ""}$${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Super admin only. The server function checks the role again. */
export function StrategyReportsAdmin() {
  const list = useServerFn(adminStrategyReports);
  const resolve = useServerFn(adminResolveStrategyFlag);
  const qc = useQueryClient();
  const reports = useQuery({ queryKey: ["admin-strategy-reports"], queryFn: () => list() });
  const [reportId, setReportId] = useState<string | null>(null);
  const [openFlag, setOpenFlag] = useState<string | null>(null);
  const selected = reports.data?.reports.find((report) => report.id === reportId) ?? reports.data?.reports[0] ?? null;

  const save = useMutation({
    mutationFn: (input: { id: string; flagId: string; resolved: boolean }) => resolve({ data: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-strategy-reports"] }),
  });

  if (reports.isLoading) return <p className="font-mono text-xs text-ink-muted">Reading strategy reports.</p>;
  if (reports.isError) return <p className="font-mono text-xs">Strategy reports could not be read.</p>;

  const history = reports.data?.reports ?? [];
  const failed = selected?.status === "failed";

  return (
    <section className="space-y-4">
      <div className="border-2 border-line bg-bg-raised p-3">
        <p className="stencil text-xs">Daily Risk Review · Admin only</p>
        <p className="mt-1 text-sm text-ink-muted">20-coin scan. Admin and Super Admin only. Holders never see this page. Knowledge Base stays private and Super Admin only.</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl">Strategy Reports</h2>
        <span className={cn("stencil rounded-full border px-3 py-1 text-xs", failed ? "border-tie bg-tie text-paper" : "border-line")}>
          {failed ? "A run failed" : "Silent in chat unless a run fails"}
        </span>
      </div>
      <p className="max-w-3xl text-sm text-ink-muted">Super admin only. 30-day history. A flag does not pause a strategy and does not place an order.</p>
      <label className="grid max-w-md gap-1 text-sm">
        History
        <select className="min-h-11 border-2 border-line bg-paper px-2" value={selected?.id ?? ""} onChange={(event) => setReportId(event.target.value)}>
          {history.length === 0 ? <option value="">No reports</option> : null}
          {history.map((report) => (
            <option key={report.id} value={report.id}>{report.reportDate} · {report.headline}</option>
          ))}
        </select>
      </label>
      {selected ? (
        <article className="border-2 border-line bg-bg-raised p-4">
          <p className="font-mono text-xs text-ink-muted">{selected.reportDate} · {selected.windowStart} to {selected.windowEnd}</p>
          <h3 className="mt-1 text-lg">{selected.headline}</h3>
          <dl className="mt-3 grid gap-3 sm:grid-cols-2">
            <div><dt className="text-xs text-ink-muted">Paper net P&amp;L</dt><dd className="font-mono text-lg">{money(selected.paperNetUsd)}</dd></div>
            <div><dt className="text-xs text-ink-muted">Flags</dt><dd className="font-mono text-lg">{selected.flagCount}</dd></div>
          </dl>
          <p className="mt-3 text-sm">{selected.summary}</p>
          <ul className="mt-4 space-y-3">
            {selected.flags.map((flag, index) => (
              <li key={flag.id} className="border-2 border-line p-3">
                <button type="button" className="min-h-11 w-full text-left" onClick={() => setOpenFlag(openFlag === flag.id ? null : flag.id)}>
                  <span className="font-semibold">{index + 1}. {flag.title}</span>
                  <span className="ml-2 stencil text-[10px]">{flag.severity}</span>
                  {flag.resolved ? <span className="ml-2 text-xs">Resolved</span> : null}
                </button>
                {openFlag === flag.id ? (
                  <div className="mt-2">
                    <p className="text-xs text-ink-muted">{flag.symbol}</p>
                    <p className="mt-1 text-sm">{flag.detail}</p>
                    <button
                      type="button"
                      className="stencil mt-3 min-h-11 border-2 border-line px-3"
                      disabled={save.isPending}
                      onClick={() => save.mutate({ id: selected.id, flagId: flag.id, resolved: !flag.resolved })}
                    >
                      {flag.resolved ? "Reopen" : "Resolve flag"}
                    </button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </article>
      ) : <p className="text-sm">No strategy report in the last 30 days.</p>}
    </section>
  );
}
