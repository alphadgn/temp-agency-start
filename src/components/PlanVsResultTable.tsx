import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { planVsResult, type PlanVsResultRow } from "@/lib/plan-vs-result.functions";
import { latestTradePerAgent } from "@/domain/agent-trade-summary";
import { useAuth } from "@/lib/auth";

const t = (iso: string | null) => (iso ? new Date(iso).toISOString().replace("T", " ").slice(0, 16) : "not reached");
const px = (n: number | null) => (n === null ? "none" : `$${Number(n.toPrecision(8)).toLocaleString("en-US", { maximumFractionDigits: 6 })}`);

const HEADS = ["Trade", "Side · entry", "Stop", "Target", "Stop loss", "Take profit", "Exit", "Slippage", "Result"] as const;

/** Per-trade plan vs result: levels, first crossing from stored candles, the exit, and whether it followed the plan. */
export function PlanVsResultTable({ summary = false }: { summary?: boolean } = {}) {
  const { user, ready } = useAuth();
  const read = useServerFn(planVsResult);
  const q = useQuery({ queryKey: ["plan-vs-result", user?.id, summary], queryFn: () => read({ data: { summary } }), enabled: ready && !!user, refetchInterval: 60_000 });
  if (!user) return null;
  return (
    <PlanVsResultView
      rows={q.data ? (summary ? latestTradePerAgent(q.data) : q.data) : null}
      loading={q.isLoading}
      error={q.error ? (q.error instanceof Error ? q.error.message : "the read failed") : null}
    />
  );
}

/** Presentation only. On phones each trade folds into a labelled card (stack-sm). */
export function PlanVsResultView({ rows, loading, error }: { rows: readonly PlanVsResultRow[] | null; loading: boolean; error: string | null }) {
  return (
    <div className="mt-3 border-t-2 border-line-soft pt-2" data-testid="plan-vs-result">
      <div className="stencil text-[10px] text-ink-muted">Plan vs result · times UTC · crossings from stored price candles</div>
      {loading && <p className="mt-1 font-mono text-[11px] text-ink-muted">Reading trades.</p>}
      {error && <p className="mt-1 font-mono text-[11px] text-tie">{error}</p>}
      {rows && rows.length === 0 && <p className="mt-1 font-mono text-[11px] text-ink-muted">No trade with a plan yet.</p>}
      {rows && rows.length > 0 && (
        <div className="mt-1 overflow-x-auto">
          <table className="stack-sm w-full border-collapse font-mono text-[11px] sm:min-w-[56rem]">
            <thead>
              <tr className="border-b-2 border-line text-left">
                {HEADS.map((h) => (
                  <th key={h} scope="col" className="px-1 py-1 font-normal text-ink-muted">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-line-soft align-top">
                  <td data-label={HEADS[0]} className="px-1 py-1">
                    <span>
                      {r.pair} · TEMP #{r.tempId}
                      <span className={`stencil ml-1 whitespace-nowrap border border-line px-1 ${r.mode === "paper" ? "bg-paper" : "accent-fill"}`}>{r.mode === "paper" ? "PAPER" : "LIVE · real funds"}</span>
                    </span>
                  </td>
                  <td data-label={HEADS[1]} className="px-1 py-1">{r.side} · {px(r.entry)}</td>
                  <td data-label={HEADS[2]} className="px-1 py-1">{px(r.stop)}</td>
                  <td data-label={HEADS[3]} className="px-1 py-1">{px(r.target)}</td>
                  <td data-label={HEADS[4]} className="px-1 py-1">{t(r.stopHitAt)}</td>
                  <td data-label={HEADS[5]} className="px-1 py-1">{t(r.targetHitAt)}</td>
                  <td data-label={HEADS[6]} className="px-1 py-1">{r.exitAt ? `${t(r.exitAt)} at ${px(r.exitPrice)}` : "still open"}</td>
                  <td data-label={HEADS[7]} className="px-1 py-1">{r.slippagePct === null ? "n/a" : `${r.slippagePct >= 0 ? "+" : ""}${r.slippagePct.toFixed(3)}%`}</td>
                  <td data-label={HEADS[8]} className={`px-1 py-1 ${r.followed === false ? "text-tie" : ""}`}>
                    <span>
                      <strong>{r.verdict}</strong>
                      {r.reason && <span className="block text-ink-muted">{r.reason}</span>}
                      {r.candleMinutes === null && <span className="block text-ink-faint">no stored candles for this period</span>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
