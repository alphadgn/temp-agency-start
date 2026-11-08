import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { readSuggestionCycles } from "@/lib/suggestion-cycles.functions";
import { SuggestionResearchChecks } from "@/components/SuggestionResearchChecks";
import { useAuth } from "@/lib/auth";
export function SuggestionCycles() {
  const { user } = useAuth();
  const read = useServerFn(readSuggestionCycles);
  const q = useQuery({ queryKey: ["suggestion-cycles", user?.id], queryFn: () => read(), refetchInterval: 30_000 });
  return <section className="mt-8 border-t-2 border-line pt-4" aria-label="Suggestion cycles">
    <h2 className="text-xl">Suggestion cycles</h2>
    {q.isPending && <p className="mt-2 font-mono text-xs">Reading recorded cycles.</p>}
    {q.error && <p role="alert" className="mt-2 font-mono text-xs text-tie">{q.error.message}</p>}
    {q.data?.length === 0 && <p className="mt-2 font-mono text-xs text-ink-muted">No recorded research opportunity yet.</p>}
    <div className="mt-3 space-y-3">{q.data?.map(cycle => <article key={cycle.id} className="border-2 border-line-soft p-3">
      <h3 className="text-base">{cycle.candidate?.name ?? `Suggestion ${cycle.suggestion_index + 1}`} · PAPER</h3>
      <p className="mt-1 font-mono text-xs">{new Date(cycle.created_at).toLocaleString()} · {cycle.decision?.action === "paper" ? "Trade paper accepted" : cycle.decision?.action === "reject" ? "Rejected" : cycle.ready_for_paper ? "Awaiting paper decision" : "Waiting for evidence"}</p>
      <p className="mt-1 break-all font-mono text-[10px] text-ink-muted">Configuration {cycle.config_hash}</p>
      {Array.isArray(cycle.stages) && <ul className="mt-2 space-y-1 font-mono text-xs">{(cycle.stages as unknown as { name: string; status: string }[]).map(stage => <li key={stage.name}>{stage.name}: {stage.status} · pre-paper</li>)}</ul>}
      {cycle.counts && <p className="mt-2 font-mono text-xs">{cycle.counts.pending} pending · {cycle.counts.open} open · {cycle.counts.closed} closed · {cycle.candidate?.status}</p>}
      {cycle.decision?.candidate_id && <SuggestionResearchChecks candidateId={cycle.decision.candidate_id} />}
    </article>)}</div>
  </section>;
}