import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { DESK_TITLE, RANK_TITLE } from "@/domain/events";
import { foldCareer } from "@/domain/career";
import { DESK_BRIEF, rankAtLeast, rungGap } from "@/domain/desks";
import { JOBS } from "@/domain/jobs";
import { padTokenId } from "@/domain/token";
import { foldRoster } from "@/domain/roster";
import { SESSION_NOTICE, useLedger } from "@/lib/ledger";
import { cn } from "@/lib/utils";
import { SectionTabs } from "@/components/SectionTabs";
import { myTemps } from "@/lib/chain.functions";
import { hireTemps } from "@/lib/assignments.functions";

export const Route = createFileRoute("/_authenticated/jobs")({
  head: () => ({
    meta: [
      { title: "Job board: assignments for your TEMPs" },
      {
        name: "description",
        content:
          "Assignments across Research, the Research Desk II, Copilot, The Floor and Training. Each states its rank floor, decisions required, mandate ceilings and the XP it pays.",
      },
      { property: "og:title", content: "Job board: TEMP Agency" },
      {
        property: "og:description",
        content:
          "Give a TEMP an assignment. Giving one appends to its employment record; nothing is overwritten.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: JobBoard,
});

function JobBoard() {
  const { events, append, nextEventId, reload } = useLedger();
  const roster = useMemo(() => foldRoster(events), [events]);
  const holdingsFn = useServerFn(myTemps);
  const hireFn = useServerFn(hireTemps);
  const qc = useQueryClient();
  // The wallet's TEMPs, so a TEMP can be picked here before it was ever hired.
  const held = useQuery({
    queryKey: ["held-temps"],
    queryFn: () => holdingsFn({ data: { refresh: false } }),
    staleTime: 60_000,
  });
  const hiredIds = useMemo(() => new Set(roster.map((r) => r.tempId)), [roster]);
  const choices = useMemo(() => {
    const ids = new Set<number>([...hiredIds, ...(held.data?.tokenIds ?? [])]);
    return [...ids].sort((a, b) => a - b);
  }, [hiredIds, held.data]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const activeId = selectedId ?? roster[0]?.tempId ?? choices[0] ?? null;
  const [lastGiven, setLastGiven] = useState<string | null>(null);
  const [hiring, setHiring] = useState(false);
  const [hireNote, setHireNote] = useState<string | null>(null);

  const career = useMemo(() => foldCareer(activeId ?? 0, events), [activeId, events]);
  const openJobIds = new Set(career.openAssignments.map((a) => a.jobId));

  const give = async (jobId: string) => {
    const job = JOBS.find((j) => j.jobId === jobId);
    if (!job || activeId === null) return;
    setHireNote(null);
    // Not hired yet: hire it first. The server reads ownerOf before it does.
    if (!hiredIds.has(activeId)) {
      setHiring(true);
      try {
        const r = await hireFn({ data: { tempIds: [activeId], desk: job.desk } });
        if (r.hired === 0 && r.skipped.length > 0) {
          setHireNote(r.skipped.join(" "));
          return;
        }
        if (r.skipped.length > 0) setHireNote(r.skipped.join(" "));
        void qc.invalidateQueries({ queryKey: ["assignments"] });
        // Read the record again once the job below is written, so the hire shows.
        setTimeout(reload, 1500);
      } catch (e) {
        setHireNote(e instanceof Error ? e.message : "The hire did not complete.");
        return;
      } finally {
        setHiring(false);
      }
    }
    const at = Date.now();
    append({
      id: nextEventId(),
      at,
      tempId: activeId,
      type: "assignment_given",
      assignmentId: `A-${activeId}-${at}`,
      jobId: job.jobId,
      desk: job.desk,
      title: job.title,
      decisionsRequired: job.decisionsRequired,
      mandateDrawdownBps: job.mandateDrawdownBps,
      mandateTurnoverTurns: job.mandateTurnoverTurns,
      xpOnSeal: job.xpOnSeal,
      xpSkill: job.xpSkill,
    });
    setLastGiven(job.title);
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="jobs" />
      <h1 className="text-2xl">Job board</h1>
      <p className="mt-2 max-w-2xl text-sm text-ink-muted">
        Every job states the desk it runs on, the rank floor to take it, the decisions it requires,
        its mandate ceilings, and what it pays in XP and to which skill. Giving a job appends an
        assignment to that TEMP&apos;s record. Nothing is overwritten and nothing is deleted.
      </p>
      <p className="mt-2 font-mono text-xs text-ink-faint">{SESSION_NOTICE}</p>

      <section className="panel mt-5 p-4">
        <label className="stencil text-ink-muted" htmlFor="job-temp">
          Assign to
        </label>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {choices.length === 0 ? (
            <span className="font-mono text-sm">
              {held.isLoading ? (
                "Reading the TEMPs in your wallet…"
              ) : (
                <>
                  No TEMP in your wallet.{" "}
                  <Link to="/hire" className="underline">
                    Get one
                  </Link>
                </>
              )}
            </span>
          ) : (
            <select
              id="job-temp"
              value={activeId ?? ""}
              onChange={(e) => {
                setSelectedId(Number(e.target.value));
                setLastGiven(null);
                setHireNote(null);
              }}
              className="border-2 border-line bg-paper px-2 py-2 font-mono text-sm"
            >
              {choices.map((id) => (
                <option key={id} value={id}>
                  {padTokenId(id)}
                  {hiredIds.has(id) ? "" : " · in wallet, hired on first job"}
                </option>
              ))}
            </select>
          )}
          {activeId !== null && (
            <>
              <span className="font-mono text-sm">
                {RANK_TITLE[career.rank]} · {career.xp} xp · {career.unitsOfWork} units
              </span>
              <Link
                to="/temps/$id"
                params={{ id: String(activeId) }}
                className="stencil underline underline-offset-2"
              >
                Open personnel file
              </Link>
            </>
          )}
        </div>
        {hiring && <p className="mt-3 font-mono text-xs">Hiring {padTokenId(activeId ?? 0)}…</p>}
        {hireNote && <p className="mt-3 font-mono text-xs text-tie">{hireNote}</p>}
        {lastGiven && (
          <p className="mt-3 font-mono text-xs text-on">
            appended: {lastGiven} given to {padTokenId(activeId ?? 0)}
          </p>
        )}
        {career.openAssignments.length > 0 && (
          <div className="mt-3 border-t-2 border-line-soft pt-3">
            <div className="stencil text-ink-muted">Open assignments</div>
            <ul className="mt-1 font-mono text-xs">
              {career.openAssignments.map((a) => (
                <li key={a.assignmentId}>
                  {a.title}: {DESK_TITLE[a.desk]}, {a.decisionsRequired} decisions required
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
        {JOBS.map((job) => {
          const qualifies = rankAtLeast(career.rank, job.rankFloor);
          const gap = rungGap(career.rank, job.desk);
          const already = openJobIds.has(job.jobId);
          return (
            <article key={job.jobId} className="panel flex flex-col p-4">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-base">{job.title}</h2>
                <span className="shrink-0 whitespace-nowrap font-mono text-xs text-ink-muted">
                  {job.jobId}
                </span>
              </div>
              <div className="mt-1 font-mono text-xs text-ink-muted">
                {DESK_TITLE[job.desk]} desk · floor {RANK_TITLE[job.rankFloor]}
              </div>
              <p className="mt-2 text-sm">{job.brief}</p>
              <p className="mt-1 text-xs text-ink-faint">{DESK_BRIEF[job.desk]}</p>

              <dl className="mt-3 grid grid-cols-2 gap-x-4 font-mono text-xs">
                <dt className="text-ink-muted">Decisions required</dt>
                <dd className="text-right tabular-nums">{job.decisionsRequired}</dd>
                <dt className="text-ink-muted">Drawdown ceiling</dt>
                <dd className="text-right tabular-nums">
                  {job.mandateDrawdownBps > 0 ? `${job.mandateDrawdownBps}bp` : "no mandate"}
                </dd>
                <dt className="text-ink-muted">Turnover ceiling</dt>
                <dd className="text-right tabular-nums">
                  {job.mandateTurnoverTurns > 0
                    ? `${job.mandateTurnoverTurns} turns`
                    : "no mandate"}
                </dd>
                <dt className="text-ink-muted">Pays on seal</dt>
                <dd className="text-right tabular-nums">
                  {job.xpOnSeal} xp ({job.xpSkill})
                </dd>
              </dl>

              <div className="mt-4 flex items-center gap-3">
                <button
                  type="button"
                  disabled={!qualifies || already || hiring || activeId === null}
                  onClick={() => void give(job.jobId)}
                  className={cn(
                    "stencil border-2 border-line px-3 py-2",
                    qualifies && !already
                      ? "bg-lime text-ink hard-sm"
                      : "cursor-not-allowed bg-sunk text-ink-faint",
                  )}
                >
                  {already ? "Already assigned" : "Assign"}
                </button>
                {!qualifies && (
                  <span className="font-mono text-xs text-ink-muted">
                    Unavailable: {RANK_TITLE[career.rank]} is below the {RANK_TITLE[job.rankFloor]}{" "}
                    floor
                    {gap > 0 ? `, ${gap} rung${gap === 1 ? "" : "s"} short` : ""}.
                  </span>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </main>
  );
}
