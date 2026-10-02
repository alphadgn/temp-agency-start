import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { DESK_TITLE, RANK_TITLE, type Skill } from "@/domain/events";
import { foldCareer } from "@/domain/career";
import { TRAINING_MODULES } from "@/domain/jobs";
import { padTokenId } from "@/domain/token";
import { foldRoster } from "@/domain/roster";
import { useLedger } from "@/lib/ledger";
import { PROBATION, trainingProgress } from "@/domain/auto-training";
import { cn } from "@/lib/utils";
import { SectionTabs } from "@/components/SectionTabs";

export const Route = createFileRoute("/_authenticated/training")({
  head: () => ({
    meta: [
      { title: "Training: modules that pay XP against a skill" },
      {
        name: "description",
        content:
          "Every hired TEMP trains itself: modules, then a paper desk, then promotion to Analyst, the first rank that may trade.",
      },
      { property: "og:title", content: "Training: TEMP Agency" },
      {
        property: "og:description",
        content:
          "Pricing, risk, execution and research modules. XP is only awarded inside an event with a stated reason.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Training,
});

const SKILL_LABEL: Record<Skill, string> = {
  pricing: "Pricing",
  risk: "Risk",
  execution: "Execution",
  research: "Research",
};

function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

function Training() {
  const { events } = useLedger();
  const roster = useMemo(() => foldRoster(events), [events]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const activeId = selectedId ?? roster[0]?.tempId ?? null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const career = useMemo(() => foldCareer(activeId ?? 0, events), [activeId, events]);
  const progress = useMemo(() => trainingProgress(activeId ?? 0, events), [activeId, events]);

  const completed = useMemo(() => {
    const done = new Set<string>();
    for (const e of events) {
      if (e.type !== "work_unit" || e.tempId !== activeId || e.desk !== "training") continue;
      const match = TRAINING_MODULES.find(
        (m) => e.xp.reason === `training module ${m.moduleId} completed`,
      );
      if (match) done.add(match.moduleId);
    }
    return done;
  }, [events, activeId]);

  if (roster.length === 0) {
    return (
      <main className="mx-auto max-w-6xl px-4 py-6">
        <SectionTabs section="jobs" />
        <h1 className="text-2xl">Training</h1>
        <p className="mt-2 text-sm">
          No TEMP is hired yet.{" "}
          <Link to="/hire" className="underline">
            Hire one
          </Link>{" "}
          and it starts training straight away.
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="jobs" />
      <h1 className="text-2xl">Training</h1>
      <p className="mt-2 max-w-2xl text-sm text-ink-muted">
        Training is automatic. The moment a TEMP is hired it takes every module, each in the time it
        states, and works a paper desk: it prices live markets and records a decision on each
        without placing anything. When both are done it is graded by the ordinary promotion gate and
        promoted to Analyst, the first rank that may trade, and moved to {DESK_TITLE.research_ii}.
        You press nothing.
      </p>

      <section className="panel mt-5 p-4">
        <label className="stencil text-ink-muted" htmlFor="training-temp">
          TEMP
        </label>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <select
            id="training-temp"
            value={activeId ?? ""}
            onChange={(e) => setSelectedId(Number(e.target.value))}
            className="border-2 border-line bg-paper px-2 py-2 font-mono text-sm"
          >
            {roster.map((t) => (
              <option key={t.tempId} value={t.tempId}>
                {padTokenId(t.tempId)}: {t.name}
              </option>
            ))}
          </select>
          <span className="font-mono text-sm">
            {RANK_TITLE[career.rank]} · {career.xp} xp
          </span>
          {activeId !== null && (
            <Link
              to="/temps/$id"
              params={{ id: String(activeId) }}
              className="stencil underline underline-offset-2"
            >
              Open personnel file
            </Link>
          )}
        </div>

        <div className="mt-4 border-2 border-line p-3" role="status">
          {progress.training ? (
            <>
              <div className="stencil">Training: not yet allowed to trade</div>
              <ul className="mt-2 space-y-1 font-mono text-xs">
                <li>
                  Modules: {progress.modulesDone} of {progress.modulesTotal}
                  {progress.nextModuleAt !== null &&
                    ` · next finishes ${progress.nextModuleAt <= now ? "on the next tick" : `at ${clock(progress.nextModuleAt)}`}`}
                </li>
                <li>
                  Paper desk ({PROBATION.title}): {progress.decisionsRecorded} of{" "}
                  {progress.decisionsRequired} decisions
                </li>
                {progress.readyNoEarlierThan !== null && (
                  <li>Ready to trade no earlier than {clock(progress.readyNoEarlierThan)}</li>
                )}
                {progress.startedAt === null && <li>Enrolling on the next tick.</li>}
              </ul>
            </>
          ) : (
            <div className="stencil">
              Trained: {RANK_TITLE[progress.rank]}. This TEMP may trade.
            </div>
          )}
        </div>

        <dl className="mt-3 grid grid-cols-2 gap-x-4 font-mono text-xs sm:grid-cols-4">
          {(Object.keys(SKILL_LABEL) as Skill[]).map((s) => (
            <div key={s} className="flex justify-between border-t-2 border-line-soft py-1">
              <dt className="text-ink-muted">{SKILL_LABEL[s]}</dt>
              <dd className="tabular-nums">{career.xpBySkill[s]} xp</dd>
            </div>
          ))}
        </dl>
      </section>

      <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {TRAINING_MODULES.map((module_) => {
          const done = completed.has(module_.moduleId);
          return (
            <article
              key={module_.moduleId}
              className={cn("panel flex flex-col p-4", done && "opacity-70")}
            >
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-base">{module_.title}</h2>
                <span className="font-mono text-xs text-ink-muted">{module_.moduleId}</span>
              </div>
              <p className="mt-2 flex-1 text-sm">{module_.summary}</p>
              <div className="mt-3 font-mono text-xs text-ink-muted">
                {SKILL_LABEL[module_.skill]} · {module_.minutes} min · pays {module_.xp} xp
              </div>
              <div
                className={cn(
                  "stencil mt-3 border-2 border-line px-3 py-2 text-center",
                  done ? "bg-lime" : "bg-paper text-ink-muted",
                )}
              >
                {done ? "Completed" : progress.training ? "In the queue" : "Not taken"}
              </div>
            </article>
          );
        })}
      </div>
    </main>
  );
}
