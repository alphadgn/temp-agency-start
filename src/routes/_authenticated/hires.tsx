import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { SectionTabs } from "@/components/SectionTabs";
import { AgentWindow } from "@/components/AgentWindow";
import { TempPortrait } from "@/components/TempPortrait";
import { buildHireProgress, type HireStage } from "@/domain/hire-progress";
import { DESK_TITLE, RANK_TITLE } from "@/domain/events";
import { padTokenId } from "@/domain/token";
import { listAssignments, runTrainingStepNow } from "@/lib/assignments.functions";
import { listWallets, myTemps } from "@/lib/chain.functions";
import { countersignPromotion } from "@/lib/desk-run.functions";
import { useLedger } from "@/lib/ledger";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/hires")({
  head: () => ({
    meta: [
      { title: "Hires Progress Dashboard: TEMP Agency" },
      {
        name: "description",
        content:
          "Track every hired TEMP across training modules, paper desk probation, promotion readiness, and stall diagnostics.",
      },
      { property: "og:title", content: "Hires Progress Dashboard: TEMP Agency" },
      {
        property: "og:description",
        content: "Live hiring roster, training progress bars, and stall diagnostics for your TEMPs.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: HiresDashboardPage,
});

type FilterKey = "all" | "posted" | "training" | "stalled";

function badgeClassFor(stage: HireStage): string {
  if (stage === "posted") return "border-on bg-on text-paper";
  if (stage === "training") return "border-line bg-lime text-ink";
  if (stage === "awaiting_countersign") return "border-line bg-amber text-ink";
  return "border-tie bg-tie text-paper";
}

function segmentFillFor(stage: HireStage): string {
  if (stage === "posted") return "bg-on";
  if (stage === "stalled") return "bg-tie";
  if (stage === "awaiting_countersign") return "bg-amber";
  return "bg-lime";
}

function HiresDashboardPage() {
  const { events, reload } = useLedger();
  const queryClient = useQueryClient();
  const readAssignments = useServerFn(listAssignments);
  const readWallets = useServerFn(listWallets);
  const readHeld = useServerFn(myTemps);
  const rerunTraining = useServerFn(runTrainingStepNow);
  const countersign = useServerFn(countersignPromotion);

  const [filter, setFilter] = useState<FilterKey>("all");
  const [busyId, setBusyId] = useState<number | "all" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  const assignmentsQuery = useQuery({
    queryKey: ["assignments"],
    queryFn: () => readAssignments(),
  });
  const walletsQuery = useQuery({
    queryKey: ["wallets"],
    queryFn: () => readWallets(),
  });
  const heldQuery = useQuery({
    queryKey: ["held-temps"],
    queryFn: () => readHeld({ data: { refresh: false } }),
    enabled: (walletsQuery.data?.length ?? 0) > 0,
  });

  const progress = useMemo(
    () =>
      buildHireProgress({
        events,
        assignments: assignmentsQuery.data ?? [],
        heldTokenIds: heldQuery.data ? heldQuery.data.tokenIds : null,
        now,
      }),
    [events, assignmentsQuery.data, heldQuery.data, now],
  );

  const visible = useMemo(() => {
    if (filter === "all") return progress.items;
    if (filter === "training") {
      return progress.items.filter(
        (i) => i.stage === "training" || i.stage === "awaiting_countersign",
      );
    }
    return progress.items.filter((i) => i.stage === filter);
  }, [progress.items, filter]);

  const handleRerunTraining = async (target: number | "all") => {
    setBusyId(target);
    setNotice(null);
    try {
      const res = await rerunTraining({ data: undefined });
      await Promise.all([
        reload(),
        queryClient.invalidateQueries({ queryKey: ["assignments"] }),
        queryClient.invalidateQueries({ queryKey: ["desk-status"] }),
      ]);
      const promotedNote =
        res.promoted.length > 0
          ? ` Promoted: ${res.promoted.map((id) => `#${padTokenId(id)}`).join(", ")}.`
          : "";
      setNotice(
        res.appended > 0
          ? `Training tick recorded ${res.appended} new event(s).${promotedNote}`
          : "Training tick completed. No modules or paper decisions were due yet.",
      );
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Training step could not run just now.");
    } finally {
      setBusyId(null);
    }
  };

  const handleCountersign = async (tempId: number) => {
    setBusyId(tempId);
    setNotice(null);
    try {
      const res = await countersign({ data: { tempId } });
      await Promise.all([
        reload(),
        queryClient.invalidateQueries({ queryKey: ["assignments"] }),
      ]);
      setNotice(res.detail);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Countersign did not complete.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="temps" />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl">Hires Progress</h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-muted">
            Every hired TEMP, its training milestones, current desk, and any stall diagnostics.
          </p>
        </div>
        {progress.summary.hired > 0 && (
          <button
            type="button"
            disabled={busyId !== null}
            onClick={() => void handleRerunTraining("all")}
            className="stencil min-h-11 border-2 border-line bg-lime px-3 py-2 text-xs text-ink disabled:opacity-50"
          >
            {busyId === "all" ? "Running training tick..." : "Run training tick"}
          </button>
        )}
      </div>

      {notice && (
        <div className="mt-4 border-2 border-line bg-paper p-3 font-mono text-xs" role="status">
          {notice}
        </div>
      )}

      <section aria-label="Hire summary" className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { key: "all" as const, label: "Hired", value: progress.summary.hired, tone: "" },
          { key: "posted" as const, label: "Posted", value: progress.summary.posted, tone: "text-on" },
          { key: "training" as const, label: "Training", value: progress.summary.training, tone: "" },
          {
            key: "stalled" as const,
            label: "Stalled",
            value: progress.summary.stalled,
            tone: progress.summary.stalled > 0 ? "text-tie" : "",
          },
        ].map((kpi) => (
          <button
            key={kpi.key}
            type="button"
            onClick={() => setFilter(kpi.key)}
            className={cn(
              "panel p-3 text-left transition-colors",
              filter === kpi.key ? "border-line bg-sunk" : "bg-paper",
            )}
          >
            <div className="stencil text-[11px] text-ink-muted">{kpi.label}</div>
            <div className={cn("mt-1 font-mono text-2xl font-bold tabular-nums", kpi.tone)}>
              {kpi.value}
            </div>
          </button>
        ))}
      </section>

      {progress.summary.hired === 0 ? (
        <section className="panel mt-6 p-5">
          <p className="text-sm">
            No TEMPs are hired yet.{" "}
            <Link to="/hire" className="underline">
              Go to Your TEMPs
            </Link>{" "}
            to select held TEMPs and start automatic training.
          </p>
        </section>
      ) : visible.length === 0 ? (
        <section className="panel mt-6 p-5">
          <p className="font-mono text-xs text-ink-muted">
            No hired TEMPs match the "{filter}" filter.
          </p>
        </section>
      ) : (
        <AgentWindow ids={visible.map((item) => item.tempId)} label="Hired TEMPs" className="mt-6">
        <section aria-label="Hired TEMPs" className="grid gap-4 md:grid-cols-2">
          {visible.map((item) => (
            <article
              key={item.tempId}
              data-agent-id={item.tempId}
              tabIndex={-1}
              className={cn(
                "panel flex flex-col gap-3 p-4",
                item.stage === "stalled" && "border-tie",
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <TempPortrait tokenId={item.tempId} className="h-12 w-12 shrink-0 border-2 border-line" />
                  <div>
                    <div className="font-display text-base font-black uppercase">
                      TEMP #{padTokenId(item.tempId)}
                    </div>
                    <div className="font-mono text-xs text-ink-muted">
                      {item.name} · {RANK_TITLE[item.rank]} · {item.xp} XP
                    </div>
                    <div className="font-mono text-[11px] text-ink-muted">
                      {item.desk ? DESK_TITLE[item.desk] : "Unassigned"}
                    </div>
                  </div>
                </div>
                <span
                  className={cn(
                    "stencil border-2 px-2 py-0.5 text-[10px]",
                    badgeClassFor(item.stage),
                  )}
                >
                  {item.stageLabel}
                </span>
              </div>

              <div>
                <div className="flex items-center justify-between font-mono text-[11px] text-ink-muted">
                  <span>
                    Modules {item.modulesDone}/{item.modulesTotal} · Paper desk{" "}
                    {item.decisionsRecorded}/{item.decisionsRequired}
                  </span>
                  <span className="tabular-nums font-bold text-ink">{item.progressPct}%</span>
                </div>
                <div className="mt-1.5 grid grid-cols-4 gap-1.5" aria-label={`Progress ${item.progressPct}%`}>
                  {[1, 2, 3, 4].map((seg) => (
                    <div
                      key={seg}
                      className={cn(
                        "h-2 border border-line",
                        seg <= item.segmentsCompleted ? segmentFillFor(item.stage) : "bg-sunk",
                      )}
                    />
                  ))}
                </div>
              </div>

              <p
                className={cn(
                  "border-2 p-2.5 font-mono text-xs",
                  item.stage === "stalled"
                    ? "border-tie bg-sunk text-tie"
                    : "border-line-soft bg-sunk text-ink",
                )}
              >
                {item.diagnostic}
              </p>

              <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
                <Link
                  to="/temps/$id"
                  params={{ id: String(item.tempId) }}
                  className="stencil text-xs underline underline-offset-2"
                >
                  Personnel file
                </Link>
                <div className="flex flex-wrap gap-2">
                  {item.stage === "awaiting_countersign" && (
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void handleCountersign(item.tempId)}
                      className="stencil border-2 border-line bg-amber px-3 py-1.5 text-[11px] text-ink disabled:opacity-50"
                    >
                      {busyId === item.tempId ? "Signing..." : "Countersign promotion"}
                    </button>
                  )}
                  {item.canRerunTraining && (
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void handleRerunTraining(item.tempId)}
                      className={cn(
                        "stencil border-2 px-3 py-1.5 text-[11px] disabled:opacity-50",
                        item.stage === "stalled"
                          ? "border-tie bg-tie text-paper"
                          : "border-line bg-paper text-ink",
                      )}
                    >
                      {busyId === item.tempId ? "Running..." : "Re-run training step"}
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </section>
        </AgentWindow>
      )}
    </main>
  );
}