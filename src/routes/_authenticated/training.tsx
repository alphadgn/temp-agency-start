import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { RANK_TITLE, type Skill } from "@/domain/events";
import { foldCareer } from "@/domain/career";
import { TRAINING_MODULES } from "@/domain/jobs";
import { padTokenId } from "@/domain/token";
import { foldRoster } from "@/domain/roster";
import { SESSION_NOTICE, useLedger } from "@/lib/ledger";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/training")({
  head: () => ({
    meta: [
      { title: "Training — modules that pay XP against a skill" },
      {
        name: "description",
        content:
          "Training is open to every rank. Completing a module appends a work unit with its XP reason. No module ever produces a position.",
      },
      { property: "og:title", content: "Training — TEMP Agency" },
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

function Training() {
  const { events, append, nextEventId } = useLedger();
  const roster = useMemo(() => foldRoster(events), [events]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const activeId = selectedId ?? roster[0]?.tempId ?? null;

  const career = useMemo(() => foldCareer(activeId ?? 0, events), [activeId, events]);

  const completed = useMemo(() => {
    const done = new Set<string>();
    for (const e of events) {
      if (e.type === "work_unit" && e.tempId === selectedId && e.desk === "training") {
        const match = TRAINING_MODULES.find((m) => e.summary.startsWith(m.title));
        if (match) done.add(match.moduleId);
      }
    }
    return done;
  }, [events, activeId]);

  const complete = (moduleId: string) => {
    const module_ = TRAINING_MODULES.find((m) => m.moduleId === moduleId);
    if (!module_ || activeId === null) return;
    append({
      id: nextEventId(),
      at: Date.now(),
      tempId: activeId,
      type: "work_unit",
      desk: "training",
      summary: `${module_.title} — training module ${module_.moduleId} completed`,
      xp: {
        amount: module_.xp,
        reason: `training module ${module_.moduleId} completed`,
        skill: module_.skill,
      },
    });
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-2xl">Training</h1>
      <p className="mt-2 max-w-2xl text-sm text-ink-muted">
        Training is open to every rank. Completing a module appends a work unit carrying its XP
        reason, exactly like any other unit of work. No module produces a position.
      </p>
      <p className="mt-2 font-mono text-xs text-ink-faint">{SESSION_NOTICE}</p>

      <section className="panel mt-5 p-4">
        <label className="stencil text-ink-muted" htmlFor="training-temp">
          Train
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
                {padTokenId(t.tempId)} — {t.name}
              </option>
            ))}
          </select>
          <span className="font-mono text-sm">
            {RANK_TITLE[career.rank]} · {career.xp} xp
          </span>
          <Link
            to="/temps/$id"
            params={{ id: String(selectedId) }}
            className="stencil underline underline-offset-2"
          >
            Open personnel file
          </Link>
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
            <article key={module_.moduleId} className="panel flex flex-col p-4">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-base">{module_.title}</h2>
                <span className="font-mono text-xs text-ink-muted">{module_.moduleId}</span>
              </div>
              <p className="mt-2 flex-1 text-sm">{module_.summary}</p>
              <div className="mt-3 font-mono text-xs text-ink-muted">
                {SKILL_LABEL[module_.skill]} · {module_.minutes} min · pays {module_.xp} xp
              </div>
              <button
                type="button"
                onClick={() => complete(module_.moduleId)}
                className={cn(
                  "stencil mt-3 border-2 border-line px-3 py-2",
                  done ? "bg-paper text-ink-muted" : "bg-lime text-ink hard-sm",
                )}
              >
                {done ? "Complete again" : "Complete module"}
              </button>
            </article>
          );
        })}
      </div>
    </main>
  );
}
