import { useState } from "react";
import { Link } from "@tanstack/react-router";

import {
  LIVE_PRINCIPLE,
  PAPER_TO_LIVE_WARNING,
  PHASES,
  PROGRESS_LABEL,
  READINESS_LABEL,
  ROADMAP_AUDIT_LABEL,
  STAGES,
  doneSet,
  isLocked,
  roadmapSummary,
  stageNumber,
  stageProgress,
  stageTicks,
  stagesOf,
  type Destination,
  type Finding,
  type Progress,
  type Readiness,
  type Stage,
} from "@/domain/trading-roadmap";
import { cn } from "@/lib/utils";

export interface RoadmapBoardRow {
  readonly key: string;
  readonly done: boolean;
  readonly updatedAt: string;
}

export interface RoadmapBoardProps {
  readonly rows: readonly RoadmapBoardRow[];
  /** Keys with a save in flight. */
  readonly saving: ReadonlySet<string>;
  /** The last failed save, shown until dismissed. */
  readonly saveError: string | null;
  readonly onDismissError: () => void;
  readonly onToggle: (key: string, done: boolean) => void;
  /** Admin-only destinations are links only when true. */
  readonly isAdmin: boolean;
}

const READINESS_CLASS: Record<Readiness, string> = {
  verified: "border-lime text-lime",
  partial: "border-amber text-amber",
  blocked: "border-tie text-tie",
  not_verified: "border-line-soft text-ink-muted",
};
const PROGRESS_CLASS: Record<Progress, string> = {
  not_started: "border-line-soft text-ink-muted",
  in_progress: "border-line text-ink",
  completed: "border-lime bg-lime text-background",
};

function Badge({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span
      className={cn("stencil inline-flex items-center border-2 px-2 py-1 text-[10px]", className)}
    >
      {children}
    </span>
  );
}

function Bar({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className="border-2 border-line-soft bg-paper p-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="stencil text-[10px] text-ink-muted">{label}</span>
        <span className="font-mono text-2xl text-lime">{value}%</span>
      </div>
      <div
        className="mt-2 h-2 bg-sunk"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
      >
        <div className="h-2 bg-lime" style={{ width: `${value}%` }} />
      </div>
      <p className="mt-2 text-xs text-ink-faint">{hint}</p>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 border-2 border-line-soft bg-paper p-3">
      <div className="stencil text-[10px] text-ink-muted">{label}</div>
      <div className="mt-1 font-mono text-sm text-ink">{children}</div>
    </div>
  );
}

function when(iso: string | null): string {
  return iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : "No ticks saved yet";
}

function DestinationLink({ d, isAdmin }: { d: Destination; isAdmin: boolean }) {
  if (d.adminOnly && !isAdmin) {
    return (
      <li className="border-2 border-line-soft px-3 py-2 text-xs text-ink-faint">
        {d.label}: admins only, not available on your account.
      </li>
    );
  }
  return (
    <li className="min-w-0">
      <Link
        to={d.to}
        {...(d.hash ? { hash: d.hash } : {})}
        className="stencil inline-flex min-h-11 items-center border-2 border-lime px-3 py-2 text-[11px] text-lime hover:bg-lime hover:text-background"
      >
        Open {d.label}
      </Link>
      {d.note && <p className="mt-1 text-xs text-ink-faint">{d.note}</p>}
    </li>
  );
}

function FindingRow({ f }: { f: Finding }) {
  return (
    <li className="border-2 border-line-soft p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge className={READINESS_CLASS[f.status]}>{READINESS_LABEL[f.status]}</Badge>
        <span className="text-sm font-semibold text-ink">{f.label}</span>
      </div>
      <dl className="mt-2 grid gap-1 text-xs text-ink-muted">
        <div>
          <dt className="inline text-ink-faint">What is incomplete: </dt>
          <dd className="inline">{f.incomplete}</dd>
        </div>
        <div>
          <dt className="inline text-ink-faint">Why it matters: </dt>
          <dd className="inline">{f.why}</dd>
        </div>
        <div>
          <dt className="inline text-ink-faint">What happens next: </dt>
          <dd className="inline">{f.next}</dd>
        </div>
        <div>
          <dt className="inline text-ink-faint">Who: </dt>
          <dd className="inline">
            {f.owner === "user" ? "A task for you" : "An engineering dependency"}
          </dd>
        </div>
        <div>
          <dt className="inline text-ink-faint">Source: </dt>
          <dd className="inline">
            {f.source === "audit"
              ? `Audit of ${ROADMAP_AUDIT_LABEL}, not a live test`
              : "The application as built, not yet confirmed in use"}
          </dd>
        </div>
      </dl>
    </li>
  );
}

function StageCard({
  stage,
  done,
  open,
  onOpen,
  props,
  isNext,
}: {
  stage: Stage;
  done: ReadonlySet<string>;
  open: boolean;
  onOpen: () => void;
  props: RoadmapBoardProps;
  isNext: boolean;
}) {
  const progress = stageProgress(stage, done);
  const ticks = stageTicks(stage, done);
  const live = stage.phase === "live";
  const nextItem = stage.checklist.find((i) => !done.has(i.key) && !isLocked(stage, i));
  const panelId = `${stage.id}-panel`;
  return (
    <li className="relative pl-12 sm:pl-16">
      {/* The rail: a numbered node on a line that runs to the next stage. */}
      <span
        aria-hidden
        className="absolute bottom-0 left-[18px] top-0 w-0.5 bg-line-soft sm:left-[26px]"
      />
      <span
        aria-hidden
        className={cn(
          "absolute left-0 top-3 flex h-10 w-10 items-center justify-center border-2 font-mono text-sm sm:h-14 sm:w-14 sm:text-lg",
          progress === "completed"
            ? "border-lime bg-lime text-background"
            : isNext
              ? "border-lime bg-background text-lime"
              : "border-line-soft bg-background text-ink-muted",
        )}
      >
        {stageNumber(stage.n)}
      </span>
      <div
        id={stage.id}
        className={cn(
          "mb-4 scroll-mt-24 border-2 bg-paper",
          open ? "border-lime" : live ? "border-dashed border-line-soft" : "border-line-soft",
        )}
      >
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onOpen}
          className="block w-full p-3 text-left hover:bg-sunk sm:p-4"
        >
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
            <div className="min-w-0">
              <div className="stencil text-[10px] text-lime">
                Stage {stageNumber(stage.n)}
                {isNext ? " · next" : ""}
              </div>
              <h3 className="mt-1 text-base text-ink sm:text-lg">{stage.title}</h3>
            </div>
            <span aria-hidden className="shrink-0 font-mono text-lg text-lime">
              {open ? "−" : "+"}
            </span>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Badge className={PROGRESS_CLASS[progress]}>
              You: {PROGRESS_LABEL[progress]} {ticks.done}/{ticks.total}
            </Badge>
            <Badge className={READINESS_CLASS[stage.readiness]}>
              System: {READINESS_LABEL[stage.readiness]}
            </Badge>
          </div>
        </button>
        {open && (
          <div id={panelId} className="border-t-2 border-line-soft p-3 sm:p-4">
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="min-w-0 space-y-5">
                <section>
                  <h4 className="stencil text-[10px] text-lime">Purpose</h4>
                  <p className="mt-1 text-sm text-ink">{stage.purpose}</p>
                  <h4 className="stencil mt-4 text-[10px] text-lime">Why it matters</h4>
                  <p className="mt-1 text-sm text-ink-muted">{stage.why}</p>
                </section>
                <section>
                  <h4 className="stencil text-[10px] text-lime">Step by step</h4>
                  <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-ink">
                    {stage.steps.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ol>
                  {stage.groups?.map((g) => (
                    <div key={g.title} className="mt-3 border-2 border-line-soft p-3">
                      <div className="stencil text-[10px] text-ink">{g.title}</div>
                      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-ink">
                        {g.steps.map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ol>
                    </div>
                  ))}
                </section>
                <section>
                  <h4 className="stencil text-[10px] text-lime">Where to go</h4>
                  <ul className="mt-2 flex flex-wrap gap-3">
                    {stage.destinations.map((d) => (
                      <DestinationLink
                        key={`${d.to}${d.hash ?? ""}`}
                        d={d}
                        isAdmin={props.isAdmin}
                      />
                    ))}
                  </ul>
                  {stage.unavailable?.map((u) => (
                    <p key={u} className="mt-2 text-xs text-ink-faint">
                      {u}
                    </p>
                  ))}
                </section>
              </div>
              <div className="min-w-0 space-y-5">
                <section>
                  <h4 className="stencil text-[10px] text-lime">A. Your checklist</h4>
                  <p className="mt-1 text-xs text-ink-faint">
                    Your own notes, saved to your account. A tick changes no setting and proves
                    nothing about the system.
                  </p>
                  <ul className="mt-2 space-y-1">
                    {stage.checklist.map((item) => {
                      const locked = isLocked(stage, item);
                      const checked = done.has(item.key) && !locked;
                      const busy = props.saving.has(item.key);
                      return (
                        <li key={item.key}>
                          <label
                            className={cn(
                              "flex min-h-11 items-center gap-3 border-2 border-line-soft px-3 py-2 text-sm",
                              locked
                                ? "text-ink-faint"
                                : "cursor-pointer text-ink hover:border-line",
                            )}
                          >
                            <input
                              type="checkbox"
                              className="h-5 w-5 shrink-0 accent-[var(--lime)]"
                              checked={checked}
                              disabled={locked || busy}
                              onChange={(e) => props.onToggle(item.key, e.target.checked)}
                            />
                            <span className="min-w-0">
                              {item.label}
                              {busy && (
                                <span className="ml-2 font-mono text-xs text-ink-faint">
                                  Saving
                                </span>
                              )}
                              {locked && (
                                <span className="mt-1 block text-xs text-tie">
                                  Locked. The application cannot verify this yet, so it cannot be
                                  ticked.
                                </span>
                              )}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </section>
                <section>
                  <h4 className="stencil text-[10px] text-lime">B. System readiness</h4>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Badge className={READINESS_CLASS[stage.readiness]}>
                      {READINESS_LABEL[stage.readiness]}
                    </Badge>
                    <span className="text-xs text-ink-faint">Not changed by your checklist.</span>
                  </div>
                  <p className="mt-2 text-sm text-ink-muted">{stage.readinessNote}</p>
                  {stage.findings.length > 0 && (
                    <>
                      <h5 className="stencil mt-3 text-[10px] text-ink-muted">Outstanding items</h5>
                      <ul className="mt-2 space-y-2">
                        {stage.findings.map((f) => (
                          <FindingRow key={f.label} f={f} />
                        ))}
                      </ul>
                    </>
                  )}
                </section>
                <section className="grid gap-3 text-sm">
                  <div>
                    <h4 className="stencil text-[10px] text-lime">Depends on</h4>
                    <p className="mt-1 text-ink-muted">
                      {stage.dependsOn.length === 0
                        ? "Nothing. Start here."
                        : stage.dependsOn.map((n) => `Stage ${stageNumber(n)}`).join(", ")}
                    </p>
                  </div>
                  <div>
                    <h4 className="stencil text-[10px] text-lime">Complete when</h4>
                    <p className="mt-1 text-ink-muted">{stage.completion}</p>
                  </div>
                  <div className="border-2 border-lime p-3">
                    <h4 className="stencil text-[10px] text-lime">Next action</h4>
                    <p className="mt-1 text-ink">
                      {nextItem
                        ? `Do this, then tick it: ${nextItem.label}`
                        : progress === "completed"
                          ? "Your checklist for this stage is complete. Reopen it any time to review."
                          : "Nothing more you can tick here. The remaining item waits on the application."}
                    </p>
                  </div>
                </section>
              </div>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

/** The roadmap page body. Presentational: progress and saving come from the caller. */
export function TradingRoadmapBoard(props: RoadmapBoardProps) {
  const done = doneSet(props.rows);
  const summary = roadmapSummary(props.rows);
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () => new Set(summary.next ? [summary.next.stage.id] : []),
  );
  const toggleOpen = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const goToNext = () => {
    const id = summary.next?.stage.id;
    if (!id) return;
    setOpen((prev) => new Set(prev).add(id));
    requestAnimationFrame(() =>
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };

  return (
    <div className="roadmap-surface border-2 border-line p-4 sm:p-8">
      <header>
        <p className="stencil text-xs text-ink">TEMP AGENCY</p>
        <h1 className="mt-1 text-[clamp(1.5rem,7vw,2.5rem)] leading-tight text-lime">
          Autonomous Trading Roadmap
        </h1>
        <p className="mt-3 max-w-3xl text-sm text-ink-muted">
          Your progression from initial application configuration to autonomous paper trading and
          controlled autonomous live trading.
        </p>
      </header>

      <p className="mt-5 border-2 border-amber p-3 text-sm text-amber">{PAPER_TO_LIVE_WARNING}</p>

      {props.saveError && (
        <div
          role="alert"
          className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-2 border-tie p-3 text-sm text-tie"
        >
          <span className="min-w-0">{props.saveError}</span>
          <button
            type="button"
            onClick={props.onDismissError}
            className="stencil min-h-11 shrink-0 border-2 border-tie px-3 py-2 text-[10px]"
          >
            Dismiss
          </button>
        </div>
      )}

      <section aria-label="Progress summary" className="mt-6">
        <div className="grid gap-3 md:grid-cols-3">
          <Bar
            label="Overall, your checklist"
            value={summary.overall}
            hint="Items you ticked across all 15 stages."
          />
          <Bar
            label="Paper trading, your checklist"
            value={summary.paper}
            hint="Stages 05 to 09 only."
          />
          <Bar
            label="Live trading, your checklist"
            value={summary.live}
            hint="Stages 10 to 15 only. Independent of paper."
          />
        </div>
        <p className="mt-2 text-xs text-ink-faint">
          These percentages count ticks. They do not measure profit, strategy quality or readiness
          to trade.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="min-w-0 border-2 border-lime bg-paper p-3 sm:col-span-2">
            <div className="stencil text-[10px] text-lime">Recommended next step</div>
            {summary.next ? (
              <>
                <p className="mt-1 text-sm text-ink">
                  Stage {stageNumber(summary.next.stage.n)}, {summary.next.stage.title}:{" "}
                  {summary.next.item.label}
                </p>
                <button
                  type="button"
                  onClick={goToNext}
                  className="stencil mt-2 min-h-11 border-2 border-lime bg-lime px-3 py-2 text-[11px] text-background"
                >
                  Go to this stage
                </button>
              </>
            ) : (
              <p className="mt-1 text-sm text-ink">
                Every item you can tick is ticked. The remaining items wait on the application.
              </p>
            )}
          </div>
          <Fact label="Stages you completed">
            {summary.completedStages} of {summary.totalStages}
          </Fact>
          <Fact label="Stages the system blocks">
            <span className="text-tie">{summary.blockedStages}</span> of {summary.totalStages}
          </Fact>
          <Fact label="Last progress update">{when(summary.lastUpdate)}</Fact>
        </div>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div className="border-2 border-line-soft p-3 text-sm">
            <div className="stencil text-[10px] text-ink">A. Your progress</div>
            <p className="mt-1 text-ink-muted">
              Actions you have completed and ticked. Saved to your account.
            </p>
          </div>
          <div className="border-2 border-line-soft p-3 text-sm">
            <div className="stencil text-[10px] text-ink">B. System readiness</div>
            <p className="mt-1 text-ink-muted">
              Whether the application supports the next operation. Labels are the findings of the
              architecture audit of {ROADMAP_AUDIT_LABEL}. They are not a live system test, work
              done since is not reflected until it is verified, and a tick never changes them.
            </p>
          </div>
        </div>
      </section>

      {PHASES.map((phase) => (
        <section key={phase.id} aria-labelledby={`phase-${phase.id}`} className="mt-10">
          <div
            className={cn("border-t-4 pt-4", phase.id === "live" ? "border-tie" : "border-lime")}
          >
            <p className="stencil text-[10px] text-ink-muted">Phase {phase.number}</p>
            <h2 id={`phase-${phase.id}`} className="mt-1 text-xl text-lime sm:text-2xl">
              {phase.title}
            </h2>
            <p className="mt-1 max-w-3xl text-sm text-ink-muted">{phase.summary}</p>
          </div>
          {phase.id === "live" && (
            <div className="mt-4 border-2 border-tie p-3">
              <p className="stencil text-[11px] text-tie">
                Real funds · separate authorization required
              </p>
              <p className="mt-2 text-sm font-semibold text-ink">{LIVE_PRINCIPLE}</p>
              <p className="mt-1 text-sm text-ink-muted">
                Live trading uses real money and needs your explicit authorization through the Go
                live flow. Nothing on this page turns it on.
              </p>
            </div>
          )}
          <ol className="mt-5">
            {stagesOf(phase.id).map((stage) => (
              <StageCard
                key={stage.id}
                stage={stage}
                done={done}
                open={open.has(stage.id)}
                onOpen={() => toggleOpen(stage.id)}
                props={props}
                isNext={summary.next?.stage.id === stage.id}
              />
            ))}
          </ol>
        </section>
      ))}
      <p className="mt-6 text-xs text-ink-faint">
        {STAGES.length} stages. This page is a guide. It does not arm a strategy, place an order,
        change a risk setting or grant a permission.
      </p>
    </div>
  );
}
