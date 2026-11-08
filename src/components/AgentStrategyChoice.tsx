import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ListChecks, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readAgentStrategyChoices, chooseAgentPaperStrategy } from "@/lib/agent-strategy.functions";
import { strategyDisplayName } from "@/domain/strategy-names";
import { useAuth } from "@/lib/auth";
export function AgentStrategyChoice({ tempId }: { tempId: number }) {
  const { user } = useAuth();
  const read = useServerFn(readAgentStrategyChoices);
  const write = useServerFn(chooseAgentPaperStrategy);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["agent-strategy-choices", user?.id], queryFn: () => read(), refetchInterval: 30_000 });
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const assignment = q.data?.assignments.find(a => a.temp_id === tempId);
  if (!assignment) return q.error ? <p className="mt-2 font-mono text-xs text-tie">{q.error.message}</p> : null;
  async function choose(strategyId: string) {
    if (!assignment) return;
    setBusy(true); setError("");
    try { await write({ data: { assignmentId: assignment.id, strategyId } }); setEditing(false); await qc.invalidateQueries({ queryKey: ["agent-strategy-choices"] }); }
    catch (e) { setError(e instanceof Error ? e.message : "The choice could not be saved."); }
    finally { setBusy(false); }
  }
  return <div className="mt-3 border-t-2 border-line-soft pt-3">
    <div className="flex items-center justify-between gap-2"><span className="stencil">PAPER cycle strategy</span>{assignment.paper_strategy_id && <Button variant="ghost" size="icon" title="Change choice before the cycle starts" aria-label={`Change TEMP ${tempId} strategy choice`} disabled={assignment.locked || busy} onClick={() => setEditing(v => !v)}><Pencil className="size-4" /></Button>}</div>
    <div className="mt-2 flex flex-col gap-1" role="group" aria-label={`TEMP ${tempId} paper strategy choice`}>
      {q.data?.strategies.map(strategy => <Button key={strategy.id} variant="outline" aria-pressed={assignment.paper_strategy_id === strategy.id} disabled={busy || assignment.locked || (!!assignment.paper_strategy_id && assignment.paper_strategy_id !== strategy.id && !editing)} className={`h-auto min-h-11 justify-start whitespace-normal rounded-none border-2 text-left font-mono text-xs ${assignment.paper_strategy_id === strategy.id ? "bg-lime text-ink" : "bg-sunk disabled:opacity-40"}`} onClick={() => void choose(strategy.id)}><ListChecks className="size-4 shrink-0" />{strategyDisplayName(strategy.name)}</Button>)}
    </div>
    {assignment.locked && <p className="mt-2 font-mono text-xs text-ink-muted">Cycle in progress. Choice locked.</p>}
    {error && <p role="alert" className="mt-2 font-mono text-xs text-tie">{error}</p>}
  </div>;
}