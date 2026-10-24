import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { planVsResult } from "@/lib/plan-vs-result.functions";
import { useAuth } from "@/lib/auth";

const t = (iso: string | null) => (iso ? new Date(iso).toISOString().replace("T", " ").slice(0, 16) : "not reached");
const px = (n: number | null) => (n === null ? "none" : `$${Number(n.toPrecision(8)).toLocaleString("en-US", { maximumFractionDigits: 6 })}`);

/** Per-trade plan vs result: levels, first crossing from stored candles, the exit, and whether it followed the plan. */
export function PlanVsResultTable() {
  const { user, ready } = useAuth();
  const read = useServerFn(planVsResult);
  const q = useQuery({ queryKey: ["plan-vs-result"], queryFn: () => read(), enabled: ready && !!user, refetchInterval: 60_000 });
  if (!user) return null;
  return (
    <div className="mt-3 border-t-2 border-line-soft pt-2">
      <div className="stencil text-[10px] text-ink-muted">Plan vs result · times UTC · crossings from stored price candles</div>
      {q.isLoading && <p className="mt-1 font-mono text-[11px] text-ink-muted">Reading trades.</p>}
      {q.error && <p className="mt-1 font-mono text-[11px] text-tie">{q.error instanceof Error ? q.error.message : "the read failed"}</p>}
      {q.data && q.data.length === 0 && <p className="mt-1 font-mono text-[11px] text-ink-muted">No trade with a plan yet.</p>}
      {q.data && q.data.length > 0 && (
        <div className="mt-1 overflow-x-auto">
          <table className="w-full min-w-[56rem] border-collapse font-mono text-[11px]">
            <thead>
              <tr className="border-b-2 border-line text-left">
                {["Trade", "Side · entry", "Stop", "Target", "Stop crossed", "Target crossed", "Exit", "Slippage", "Result"].map((h) => (
                  <th key={h} className="px-1 py-1 font-normal text-ink-muted">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {q.data.map((r) => (
                <tr key={r.id} className="border-b border-line-soft align-top">
                  <td className="px-1 py-1">
                    {r.pair} · TEMP #{r.tempId}
                    <span className={`stencil ml-1 border border-line px-1 ${r.mode === "paper" ? "bg-paper" : "bg-amber"}`}>{r.mode === "paper" ? "PAPER" : "LIVE · real funds"}</span>
                  </td>
                  <td className="px-1 py-1">{r.side} · {px(r.entry)}</td>
                  <td className="px-1 py-1">{px(r.stop)}</td>
                  <td className="px-1 py-1">{px(r.target)}</td>
                  <td className="px-1 py-1">{t(r.stopHitAt)}</td>
                  <td className="px-1 py-1">{t(r.targetHitAt)}</td>
                  <td className="px-1 py-1">{r.exitAt ? `${t(r.exitAt)} at ${px(r.exitPrice)}` : "still open"}</td>
                  <td className="px-1 py-1">{r.slippagePct === null ? "n/a" : `${r.slippagePct >= 0 ? "+" : ""}${r.slippagePct.toFixed(3)}%`}</td>
                  <td className={`px-1 py-1 ${r.followed === false ? "text-tie" : ""}`}>
                    <strong>{r.verdict}</strong>
                    {r.reason && <span className="block text-ink-muted">{r.reason}</span>}
                    {r.candleMinutes === null && <span className="block text-ink-faint">no stored candles for this period</span>}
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
