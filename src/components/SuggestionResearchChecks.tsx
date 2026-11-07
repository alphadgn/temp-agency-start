import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readSuggestionResearch, runSuggestionResearchChecks } from "@/lib/suggestion-research.functions";
import type { ResearchStage } from "@/domain/suggestion-research";

export function SuggestionResearchChecks({ candidateId }: { candidateId: string }) {
  const read = useServerFn(readSuggestionResearch);
  const run = useServerFn(runSuggestionResearchChecks);
  const checks = useQuery({ queryKey: ["suggestion-research", candidateId], queryFn: () => read({ data: { candidateId } }), refetchInterval: 60_000 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stages = Array.isArray(checks.data?.stages) ? checks.data.stages as unknown as ResearchStage[] : [];
  return <div className="mt-3 border-t-2 border-line-soft pt-2">
    <div className="flex items-center justify-between gap-2"><h4>Research checks · PAPER</h4>
      <Button size="icon" variant="ghost" title="Update research checks" aria-label="Update research checks" disabled={busy}
        onClick={async () => { setBusy(true); setError(null); try { await run(); await checks.refetch(); } catch (e) { setError(e instanceof Error ? e.message : "Checks could not be updated."); } finally { setBusy(false); } }}><RefreshCw /></Button>
    </div>
    {!checks.data && !checks.isError && <p>Waiting for the first configuration and evidence check.</p>}
    {stages.map((s) => <div key={s.name} className="mt-2"><p className="font-bold">{s.name} · {s.status}</p><ul className="list-disc pl-4">{s.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
      {s.history && <div className="mt-2">
        <p className="font-bold">BACKTEST · exact Re-entry configuration</p>
        <p>Costs: {s.history.feeSource}</p>
        <p>Forward holdout starts {new Date(s.history.freezeAt).toLocaleString()}</p>
        {s.history.walkForward && <div className="mt-2">
          <p className="font-bold">Walk-forward exit selection · {s.history.walkForward.status}</p>
          <p>{s.history.walkForward.configurations} exact configurations · {s.history.walkForward.trainMonths} training months / {s.history.walkForward.testMonths} test months</p>
          <ul className="list-disc pl-4">{s.history.walkForward.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          {s.history.walkForward.folds.map((f) => <div key={f.trainFrom} className="mt-2 border-t border-line-soft pt-2">
            <p>Test {new Date(f.trainTo).toLocaleDateString()} to {new Date(f.testTo).toLocaleDateString()}</p>
            <p>Training net {f.train ? `$${f.train.netUsd.toFixed(2)}` : "unknown"} · test net {f.test && !f.reasons.length ? `$${f.test.netUsd.toFixed(2)}` : "comparison incomplete"}</p>
            <ul className="list-disc pl-4">{f.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          </div>)}
        </div>}
        {[...s.history.windows.map((w) => ({ ...w, label: "Historical window" })), ...(s.history.holdout ? [{ ...s.history.holdout, label: "Forward holdout" }] : [])].map((w) => <dl key={`${w.label}-${w.from}`} className="mt-2 border-t border-line-soft pt-2">
          <dt className="font-bold">{w.label} · {new Date(w.from).toLocaleDateString()} to {new Date(w.to).toLocaleDateString()}</dt>
          <dd>{w.trades} closed trades · closed net ${w.netUsd.toFixed(2)} · closed drawdown ${w.drawdownUsd.toFixed(2)}</dd>
          <dd>Cash baseline ${w.cashNetUsd.toFixed(2)} · buy and hold {w.buyHoldNetUsd === null ? "comparison incomplete" : `$${w.buyHoldNetUsd.toFixed(2)}`}</dd>
          {w.openAtEnd > 0 && <dd className="text-tie">{w.openAtEnd} positions unresolved at the boundary. Total result unknown.</dd>}
        </dl>)}
      </div>}
    </div>)}
    {checks.data && <p className="mt-2 text-ink-muted">Checked {new Date(checks.data.checked_at).toLocaleString()}</p>}
    {(error || checks.error) && <p role="alert" className="mt-2 text-tie">{error || checks.error?.message}</p>}
  </div>;
}