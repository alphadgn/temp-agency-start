import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { FlaskConical, X, LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";
import { paperAdjustment, REVIEW_LIVE_BLOCKER } from "@/domain/review-paper";
import type { Suggestion, SuggestionLabel } from "@/domain/risk-review";
import { readPaperTournament } from "@/lib/tournament.functions";
import { decideReviewSuggestion, readReviewDecisions } from "@/lib/review-paper.functions";
import { preparePaperOpportunity, readPaperOpportunities } from "@/lib/review-opportunity.functions";
import { SuggestionResearchChecks } from "@/components/SuggestionResearchChecks";
import { canStagePaper, type QcVerdict } from "@/domain/review-qc";

export function ReviewSuggestionActions({ reviewId, index, suggestion, qcVerdict }: { reviewId: string; index: number; suggestion: Suggestion & { label?: SuggestionLabel | undefined }; qcVerdict: QcVerdict }) {
  const qcAllowsPaper = canStagePaper(qcVerdict);
  const qc = useQueryClient();
  const read = useServerFn(readReviewDecisions);
  const tournament = useServerFn(readPaperTournament);
  const decide = useServerFn(decideReviewSuggestion);
  const prepare = useServerFn(preparePaperOpportunity);
  const readOpportunities = useServerFn(readPaperOpportunities);
  const opportunities = useQuery({ queryKey: ["review-opportunities", reviewId], queryFn: () => readOpportunities({ data: { reviewId } }) });
  const decisions = useQuery({ queryKey: ["review-decisions", reviewId], queryFn: () => read({ data: { reviewId } }) });
  const paper = useQuery({ queryKey: ["paper-tournament"], queryFn: () => tournament(), refetchInterval: 60_000 });
  const [sourceId, setSourceId] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saved = decisions.data?.find((d) => d.suggestion_index === index);
  const eligible = paper.data?.candidates.filter((c) => c.status === "running" && c.venue === "kraken" && paperAdjustment(suggestion, c.config).ok) ?? [];
  const selected = eligible.find((c) => c.id === sourceId) ?? eligible[0];
  const candidate = paper.data?.candidates.find((c) => c.id === saved?.candidate_id);
  const reserve = paper.data?.account?.reserveUsd;
  const opportunity = opportunities.data?.find(o => o.suggestion_index === index && o.source_candidate_id === (saved?.source_candidate_id ?? selected?.id));
  const stages = Array.isArray(opportunity?.stages) ? opportunity.stages as unknown as { name: string; status: string; reasons: string[] }[] : [];
  const observations = Array.isArray(opportunity?.observation) ? opportunity.observation as unknown as { pair: string; price: number | null; observedAt: string | null; source: string; feeSource: string }[] : [];
  const preflight = <div className="space-y-2 font-mono text-xs">{opportunity && <><p className="font-bold">Research opportunity · {new Date(opportunity.created_at).toLocaleString()}</p><p className="break-all text-[10px] text-ink-muted">Exact configuration {opportunity.config_hash}</p>{observations.map(o => <p key={o.pair}>{o.pair}: {o.price === null ? "unknown" : `$${o.price}`} · {o.source} · {o.observedAt ? `${new Date(o.observedAt).toISOString().slice(0,19)} UTC` : "time unknown"}<span className="block text-ink-muted">{o.feeSource}</span></p>)}{stages.map(stage => <div key={stage.name} className="border-l-2 border-line-soft pl-2"><strong>{stage.name}: {stage.status}</strong>{stage.reasons.map(reason => <p key={reason} className="text-ink-muted">{reason}</p>)}</div>)}</>}</div>;
  async function runPreflight() {
    if (!selected || !qcAllowsPaper) return;
    setBusy(true); setError(null);
    try { await prepare({ data: { reviewId, index, sourceCandidateId: selected.id } }); await opportunities.refetch(); }
    catch (e) { setError(e instanceof Error ? e.message : "The opportunity could not be prepared."); }
    finally { setBusy(false); }
  }

  async function submit(action: "paper" | "reject") {
    if (action === "paper" && !qcAllowsPaper) { setError("QC inspection must pass before paper staging."); return; }
    setBusy(true);
    setError(null);
    try {
      const result = await decide({ data: { reviewId, index, action, ...(action === "paper" && selected ? { sourceCandidateId: selected.id } : {}) } });
      if (!result.ok) setError(result.reason);
      else {
        setConfirming(false);
        await Promise.all([qc.invalidateQueries({ queryKey: ["review-decisions", reviewId] }), qc.invalidateQueries({ queryKey: ["paper-tournament"] })]);
      }
    } catch {
      setError("The decision could not be saved. Live settings are unchanged.");
    } finally {
      setBusy(false);
    }
  }

  if (saved) return (
    <div className="mt-3 border-t-2 border-line-soft pt-2 font-mono text-xs">
      {preflight}
      {saved.action === "reject" ? <p>Rejected · {new Date(saved.created_at).toLocaleString()}</p> : <>
        <p className="font-bold">PAPER · {candidate?.name ?? "Research agent started"}</p>
        {candidate && <p className="mt-1">{candidate.open} open · {candidate.pending} pending · {candidate.stats.trades} closed trades · net after fees ${candidate.stats.netUsd.toFixed(2)} · drawdown ${candidate.stats.maxDrawdownUsd.toFixed(2)} · {candidate.gate.label}</p>}
        {saved.candidate_id && <SuggestionResearchChecks candidateId={saved.candidate_id} />}
        <Link className="mt-2 inline-block underline" to="/strategy/$venue/$category" params={{ venue: "kraken", category: "crypto" }}>View paper research results</Link>
      </>}
    </div>
  );

  return (
    <div className="mt-3 space-y-2">
      {eligible.length > 0 && <label className="block font-mono text-xs">Paper research agent
        <select aria-label={`Paper research agent for suggestion ${index + 1}`} value={selected?.id ?? ""} onChange={(e) => { setSourceId(e.target.value); setConfirming(false); }} className="mt-1 block w-full min-w-0 border-2 border-line bg-paper p-2">
          {eligible.map((c) => <option key={c.id} value={c.id}>{c.name} · PAPER</option>)}
        </select>
      </label>}
      {preflight}
      <Button variant="outline" className="min-h-11 rounded-none border-2 font-mono text-xs" disabled={!qcAllowsPaper || busy || !selected || !!opportunity} onClick={() => void runPreflight()}><FlaskConical />Run Research / Fact-check / QC</Button>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="min-h-11 rounded-none border-2 border-line bg-lime font-mono text-xs" disabled={!qcAllowsPaper || busy || !decisions.isSuccess || !selected || !opportunity?.ready_for_paper || Date.parse(opportunity.expires_at) <= Date.now() || reserve === undefined || reserve < 250} onClick={() => setConfirming(true)}><FlaskConical />Apply to paper</Button>
        <Button variant="outline" title={REVIEW_LIVE_BLOCKER} className="min-h-11 rounded-none border-2 font-mono text-xs" disabled><LockKeyhole />Go live</Button>
        <Button variant="outline" className="min-h-11 rounded-none border-2 border-line font-mono text-xs" disabled={busy || !decisions.isSuccess} onClick={() => void submit("reject")}><X />{busy ? "Saving..." : "Reject"}</Button>
      </div>
      <p className="font-mono text-xs text-ink-muted">{REVIEW_LIVE_BLOCKER}</p>
      {paper.isError || decisions.isError ? <p role="alert" className="font-mono text-xs text-tie">Paper research or saved decisions could not be read. Retry by reopening this review.</p> : !paper.isPending && !selected ? <p className="font-mono text-xs text-ink-muted">No running paper research agent matches this exact adjustment.</p> : reserve !== undefined && reserve < 250 ? <p className="font-mono text-xs text-ink-muted">PAPER reserve ${reserve.toFixed(2)}. A new research agent needs $250.</p> : null}
      {confirming && selected && <div className="border-t-2 border-line pt-2 font-mono text-xs">
        <p>Start a separate PAPER copy of {selected.name} with this adjustment? $250 comes from your paper reserve, with $10 per trade. Your live strategy and existing trades stay unchanged. Entries wait for real market signals.</p>
        <div className="mt-2 flex flex-wrap gap-2"><Button variant="outline" className="min-h-11 rounded-none border-2 border-line bg-lime" disabled={busy} onClick={() => void submit("paper")}><FlaskConical />{busy ? "Starting..." : "Confirm paper"}</Button><Button variant="ghost" className="min-h-11 rounded-none" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button></div>
      </div>}
      {error && <p role="alert" className="font-mono text-xs text-tie">{error}</p>}
    </div>
  );
}