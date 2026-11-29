import { PolarAngleAxis, PolarGrid, Radar, RadarChart, ResponsiveContainer } from "recharts";

import {
  CAREER_PAPER_MANDATE,
  COMPETENCY_NAME,
  RANK_KPI_WEIGHTS,
  careerDeskAccess,
  careerDeskLabel,
  competencyReport,
  seniorScorecardFromEvidence,
} from "@/domain/career-ladder";
import type { CareerRecord, PromotionVerdict } from "@/domain/career";
import { DESK_TITLE, RANK_ORDER, RANK_TITLE, type Desk, type EmploymentEvent } from "@/domain/events";
import { cn } from "@/lib/utils";

const DESKS: readonly Desk[] = ["training", "research", "research_ii", "copilot", "floor"];

function Mark({ met }: { met: boolean }) {
  return <span className={cn("font-mono text-sm", met ? "text-on" : "text-tie")}>{met ? "[x]" : "[ ]"}</span>;
}

/** Nine competencies, the next gate, desk access, and separate XP and PAPER charts. */
export function CareerLadderPanel({ career, verdict, events }: { career: CareerRecord; verdict: PromotionVerdict; events: readonly EmploymentEvent[] }) {
  const report = competencyReport(career.rank, career.evidence);
  const scored = report.filter((row) => row.score !== null).length;
  const radar = report.map((row) => ({ name: shortName(row.id), score: row.score ?? 0, required: row.required ?? 0 }));
  const mandate = CAREER_PAPER_MANDATE[career.rank];
  const paper = paperPoints(events, career.tempId);
  const xp = career.xpAwards.map((award, index) => ({ index, xp: runningXp(career.xpAwards, index) }));
  const scorecard = seniorScorecardFromEvidence(career.evidence, null);

  return (
    <section className="panel mt-6 p-4">
      <h2 className="text-lg">Career ladder</h2>
      <p className="mt-1 text-sm text-ink-muted">
        {RANK_TITLE[career.rank]}
        {verdict.nextRank ? ` · next ${RANK_TITLE[verdict.nextRank]}` : " · The Floor is the last rung"}
        {` · ${career.xp} xp · ${scored} of 9 competencies scored`}
      </p>
      <ol className="mt-3 border-2 border-line">
        {[...RANK_ORDER].reverse().map((rank) => {
          const index = RANK_ORDER.indexOf(rank);
          const current = RANK_ORDER.indexOf(career.rank);
          const state = index < current ? "Cleared" : index === current ? "Current" : "Locked";
          return (
            <li key={rank} className={cn("flex items-baseline justify-between gap-3 border-b-2 border-line-soft px-3 py-2 last:border-b-0", rank === "floor_trader" && "bg-lime", state === "Current" && rank !== "floor_trader" && "bg-bg-raised")}>
              <span className="font-mono text-sm">L{index + 1} {RANK_TITLE[rank]}</span>
              <span className="stencil text-ink-muted">{state}</span>
            </li>
          );
        })}
      </ol>

      <h3 className="mt-5 text-base">Competencies</h3>
      <p className="mt-1 text-sm text-ink-muted">Scores come from the record. A blank is no evidence, not a score of zero. Nothing here is self-assessed.</p>
      <div className="mt-3 h-64">
        <ResponsiveContainer width="100%" height="100%">
          <RadarChart data={radar}>
            <PolarGrid />
            <PolarAngleAxis dataKey="name" tick={{ fontSize: 10 }} />
            <Radar dataKey="required" stroke="currentColor" fill="transparent" name="Minimum" />
            <Radar dataKey="score" stroke="currentColor" fill="currentColor" fillOpacity={0.2} name="Score" />
          </RadarChart>
        </ResponsiveContainer>
      </div>
      <ul className="mt-3 border-2 border-line">
        {report.map((row) => (
          <li key={row.id} className="flex flex-wrap items-baseline gap-x-3 border-b-2 border-line-soft px-3 py-2 last:border-b-0">
            <Mark met={row.met} />
            <span className="font-display text-sm font-bold uppercase tracking-tight">{row.name}</span>
            <span className="font-mono text-xs text-ink-muted">{row.score === null ? "no evidence" : `${row.score} / 5`}{row.required === null ? "" : ` · minimum ${row.required}`}</span>
          </li>
        ))}
      </ul>

      <h3 className="mt-5 text-base">Desks</h3>
      <ul className="mt-2 border-2 border-line">
        {DESKS.map((desk) => {
          const access = careerDeskAccess(career.rank, desk);
          return (
            <li key={desk} className="flex items-baseline justify-between gap-3 border-b-2 border-line-soft px-3 py-2 last:border-b-0">
              <span>{DESK_TITLE[desk]}</span>
              <span className="stencil text-ink-muted">{careerDeskLabel(access)}</span>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 font-mono text-xs text-ink-muted">
        {mandate ? `Career paper mandate: up to $${mandate.maxStakeUsd} a position and ${mandate.maxOpen} open. PAPER only.` : "No career paper orders at this rank."}
        {career.evidence.riskFrozen ? " Risk freeze is on. Promotion does not clear it." : " Risk freeze is clear."}
        {career.evidence.designations.length > 0 ? ` Floor designation: ${career.evidence.designations.join(", ")}.` : " No Floor designation is on the record."}
      </p>

      <h3 className="mt-5 text-base">XP</h3>
      <p className="mt-1 text-sm text-ink-muted">Career XP from logged work. This is not P&amp;L.</p>
      {xp.length === 0 ? <p className="mt-2 font-mono text-xs">No XP awards on this record.</p> : <Bars rows={xp.map((point) => point.xp)} />}

      <h3 className="mt-5 text-base">PAPER fills</h3>
      <p className="mt-1 text-sm text-ink-muted">PAPER. Simulated fills only. Missing prices are left out.</p>
      {paper.length === 0 ? <p className="mt-2 font-mono text-xs">No paper fills on this record.</p> : <Bars rows={paper} />}

      <h3 className="mt-5 text-base">Scorecard</h3>
      {scorecard.complete && scorecard.total !== null ? (
        <p className="mt-1 font-mono text-sm">{scorecard.total.toFixed(2)} · {scorecard.band}. Weights for {RANK_TITLE[career.rank]} are separate from this Senior Trader card.</p>
      ) : (
        <p className="mt-1 text-sm text-ink-muted">Not scored. A category has no evidence, so no total is shown.</p>
      )}
      <p className="mt-1 font-mono text-[11px] text-ink-faint">Role weights sum to {RANK_KPI_WEIGHTS[career.rank].reduce((sum, row) => sum + row.weight, 0).toFixed(2)}.</p>
    </section>
  );
}

function shortName(id: keyof typeof COMPETENCY_NAME): string {
  if (id === "market") return "Market";
  if (id === "execution") return "Execution";
  if (id === "risk") return "Risk";
  if (id === "strategy") return "Strategy";
  if (id === "performance") return "Performance";
  if (id === "communication") return "Communication";
  if (id === "leadership") return "Leadership";
  if (id === "integrity") return "Integrity";
  return "Innovation";
}

function runningXp(awards: CareerRecord["xpAwards"], index: number): number {
  return awards.slice(0, index + 1).reduce((sum, award) => sum + award.amount, 0);
}

function paperPoints(events: readonly EmploymentEvent[], tempId: number): number[] {
  const marks: number[] = [];
  for (const event of events) {
    if (event.tempId !== tempId || event.type !== "financial_result" || event.mode !== "paper" || event.markCents === null) continue;
    marks.push(event.markCents - event.costCents);
  }
  return marks;
}

function Bars({ rows }: { rows: readonly number[] }) {
  const peak = Math.max(1, ...rows.map((value) => Math.abs(value)));
  return (
    <div className="mt-2 flex h-16 items-end gap-px border-2 border-line p-1" aria-hidden="true">
      {rows.slice(-40).map((value, index) => (
        <div key={index} className="flex-1 bg-ink" style={{ height: `${Math.max(8, (Math.abs(value) / peak) * 100)}%` }} />
      ))}
    </div>
  );
}
