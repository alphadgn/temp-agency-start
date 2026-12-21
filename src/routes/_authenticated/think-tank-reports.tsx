import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import {
  BELL_SESSIONS,
  BELL_SESSION_LABEL,
  BELL_SCAN_CADENCE_LABEL,
  BELL_SCAN_LEAD_MINUTES,
  bellSessionOfSlot,
  latestBellReports,
} from "@/domain/bell-scans";
import { THINK_TANK_REPORT_ANCHOR } from "@/domain/notification-routing";
import { THINK_TANK_STAGES, stageLabel, validateLiveIndicatorScorecard, type LiveIndicatorScorecard, type StageMap } from "@/domain/muse-qc";
import { listThinkTankReports } from "@/lib/think-tank-reports.functions";

export const Route = createFileRoute("/_authenticated/think-tank-reports")({
  head: () => ({
    meta: [
      { title: "Think Tank Cycle Reports: TEMP Agency" },
      { name: "description", content: "London and New York Think Tank Cycle Reports for staff and holders with at least 10 TEMP NFTs." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ThinkTankReportsPage,
});

interface CycleView {
  id: string;
  slotKey: string;
  scheduledFor: string;
  status: string;
  stages: StageMap;
  liveIndicatorScorecard: unknown;
  passedCount: number;
  sentBackCount: number;
  strickenCount: number;
  reportSummary: string | null;
}

interface RecommendationView {
  id: string;
  cycleId: string | null;
  findingKey: string;
  status: string;
  title: string;
  rationale: string;
  failCount: number;
  blockedFromReentry: boolean;
  liveIndicatorScorecard: unknown;
}

function NotFoundLike() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-16">
      <h1 className="text-[clamp(1.5rem,7vw,1.875rem)]">Not found</h1>
      <p className="mt-2 text-sm text-ink-muted">There is nothing at this address.</p>
      <Link to="/" className="stencil mt-4 inline-block min-h-11 border-2 border-line bg-bg-raised px-3 py-2">Go home</Link>
    </main>
  );
}

function pct(value: number): string {
  return `${Math.round(value * 1000) / 10}%`;
}

function Scorecard({ value }: { value: unknown }) {
  const checked = validateLiveIndicatorScorecard(value);
  if (!checked.ok) return null;
  const card: LiveIndicatorScorecard = checked.scorecard;
  const cells: [string, string][] = [
    ["Win rate", pct(card.win_rate)],
    ["Realized P&L", card.realized_pnl.toFixed(2)],
    ["Drawdown", card.drawdown.toFixed(2)],
    ["Stop-loss hit rate", pct(card.stop_loss_hit_rate)],
    ["Take-profit hit rate", pct(card.take_profit_hit_rate)],
    ["Execution vs signal slippage", pct(card.execution_vs_signal_slippage)],
    ["Baseline delta", card.baseline_delta.toFixed(2)],
    ["Trades opened", String(card.trades_opened)],
  ];
  return (
    <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
      {cells.map(([label, cell]) => (
        <div key={label} className="border border-line bg-paper p-2">
          <dt className="text-[11px] text-ink-muted">{label}</dt>
          <dd className="font-mono text-sm">{cell}</dd>
        </div>
      ))}
    </dl>
  );
}

function CycleCard({ cycle, verdicts, position, total }: { cycle: CycleView; verdicts: RecommendationView[]; position: number; total: number }) {
  const session = bellSessionOfSlot(cycle.slotKey);
  const heading = session ? `${BELL_SESSION_LABEL[session]} report · ${cycle.scheduledFor.slice(0, 10)}` : cycle.slotKey;
  return (
    <li className="min-h-full snap-start bg-bg-raised p-3">
      <p className="stencil sticky top-0 z-10 -mx-3 -mt-3 mb-3 border-b-2 border-line bg-bg-sunk px-3 py-2 text-xs">
        Report {position} of {total} · {position === 1 ? "Latest" : "Previous"}
        {position < total ? <span className="text-ink-muted"> · scroll for the previous report</span> : null}
      </p>
      <p className="font-mono text-xs text-ink-muted">{cycle.scheduledFor} · {cycle.status}</p>
      <h3 className="mt-1 text-lg">{heading}</h3>
      {cycle.reportSummary ? <p className="mt-1 text-sm">{cycle.reportSummary}</p> : null}
      <ol className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {THINK_TANK_STAGES.map((stage, index) => {
          const record = cycle.stages?.[stage];
          return (
            <li key={stage} className="border border-line bg-paper p-2">
              <p className="text-[11px] text-ink-muted">{index + 1}</p>
              <p className="text-sm font-semibold">{stageLabel(stage)}</p>
              <p className="font-mono text-xs">{record?.status ?? "pending"}</p>
              {record?.completed_at ? <p className="font-mono text-[11px] text-ink-muted">{record.completed_at}</p> : null}
              {record?.started_at && !record.completed_at ? <p className="font-mono text-[11px] text-ink-muted">{record.started_at}</p> : null}
            </li>
          );
        })}
      </ol>
      <p className="mt-3 font-mono text-xs">Passed {cycle.passedCount} · Sent back {cycle.sentBackCount} · Stricken {cycle.strickenCount}</p>
      <Scorecard value={cycle.liveIndicatorScorecard} />
      <ul className="mt-3 space-y-2">
        {verdicts.map((row) => (
          <li key={row.id} className="border border-line p-2">
            <p className="font-mono text-xs text-ink-muted">{row.status} · {row.findingKey}</p>
            <p className="text-sm font-semibold">{row.title}</p>
            <p className="text-sm">{row.rationale}</p>
            {row.status === "sent_back" && row.failCount === 1 ? <p className="stencil mt-1 text-xs">Strike 1/2</p> : null}
            {row.blockedFromReentry || row.status === "stricken_backtest_only" ? (
              <p className="mt-1 flex flex-wrap gap-2">
                <span className="stencil border border-line bg-tie px-2 py-1 text-[11px] text-paper">Strike 2/2</span>
                <span className="stencil border border-line px-2 py-1 text-[11px]">BLOCKED FROM RE-ENTRY</span>
                <span className="stencil border border-line px-2 py-1 text-[11px]">PRESERVED IN DB FOR BACKTESTING</span>
              </p>
            ) : null}
            <Scorecard value={row.liveIndicatorScorecard} />
          </li>
        ))}
      </ul>
    </li>
  );
}

function ThinkTankReportsPage() {
  const load = useServerFn(listThinkTankReports);
  const report = useQuery({ queryKey: ["think-tank-reports"], queryFn: () => load(), refetchInterval: 15_000 });
  if (report.isLoading) return <main className="mx-auto max-w-6xl px-4 py-6 font-mono text-xs text-ink-muted">Reading cycle reports.</main>;
  if (report.isError) return <NotFoundLike />;
  const cycles = (report.data?.cycles ?? []) as CycleView[];
  const recommendations = (report.data?.recommendations ?? []) as RecommendationView[];
  const offerings = (report.data?.offerings ?? []) as {
    findingKey: string;
    title: string;
    presentation: "current" | "archive";
    offeredAt: string;
    placesOrders: false;
    ageStamp: string | null;
  }[];
  const current = offerings.filter((row) => row.presentation === "current");
  const archived = offerings.filter((row) => row.presentation === "archive");
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-[clamp(1.5rem,7vw,1.875rem)]">Think Tank Cycle Reports</h1>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        {BELL_SCAN_CADENCE_LABEL} Each scan starts {BELL_SCAN_LEAD_MINUTES} minutes before its session opens, including weekends and holidays. Research, Fact-check, QC, and the Chief of Staff file the offering before the bell. Senior Technical Analyst 1 does not hold that offering. The Senior Technical Advisor reviews after the bell. Informational only.
      </p>
      <section className="mt-6">
        <h2 className="text-lg">Current offering</h2>
        <p className="mt-1 text-sm text-ink-muted">Filed at the Chief pass as paper and as a live presentation. Neither copy is armed, and neither places an order. A setup past its window is in the archive with its offered time.</p>
        <ul className="mt-2 space-y-2">
          {current.length === 0 ? <li className="text-sm">No current offering.</li> : current.map((row) => (
            <li key={`${row.findingKey}-${row.offeredAt}`} className="border border-line p-2">
              <p className="font-semibold">{row.title}</p>
              <p className="font-mono text-xs text-ink-muted">{row.offeredAt} · paper and live presentation · places orders: no</p>
            </li>
          ))}
        </ul>
        <h2 className="mt-4 text-lg">Archive</h2>
        <ul className="mt-2 space-y-2">
          {archived.length === 0 ? <li className="text-sm">No archived offering.</li> : archived.map((row) => (
            <li key={`${row.findingKey}-${row.offeredAt}-archive`} className="border border-line p-2 text-sm">
              {row.title} <span className="font-mono text-xs text-ink-muted">{row.offeredAt}{row.ageStamp ? ` · age ${row.ageStamp}` : ""}</span>
            </li>
          ))}
        </ul>
      </section>
      <nav aria-label="Reports by session" className="mt-6 flex flex-wrap gap-2">
        {BELL_SESSIONS.map((session) => (
          <a key={session} href={`#${THINK_TANK_REPORT_ANCHOR[session]}`} className="stencil inline-flex min-h-11 items-center border-2 border-line bg-bg-raised px-3 py-2 text-xs">
            {BELL_SESSION_LABEL[session]} reports
          </a>
        ))}
      </nav>
      {BELL_SESSIONS.map((session) => {
        const rows = latestBellReports(cycles, session);
        return (
          <section key={session} id={THINK_TANK_REPORT_ANCHOR[session]} className="mt-6 scroll-mt-24">
            <h2 className="text-xl">{BELL_SESSION_LABEL[session]} reports</h2>
            <p className="mt-1 text-sm text-ink-muted">
              Scan starts {BELL_SCAN_LEAD_MINUTES} minutes before the {BELL_SESSION_LABEL[session]} bell.
            </p>
            {rows.length === 0 ? <p className="mt-2 text-sm">No {BELL_SESSION_LABEL[session]} cycle has been recorded yet.</p> : (
              <>
                <p className="mt-1 font-mono text-xs text-ink-muted">
                  {rows.length === 1 ? "Showing the most recent report." : "Showing the two most recent reports, one at a time. Scroll inside the box for the previous one."}
                </p>
                <ul
                  tabIndex={0}
                  role="region"
                  aria-label={`${BELL_SESSION_LABEL[session]} reports, newest first`}
                  className="mt-3 h-[70vh] snap-y snap-proximity divide-y-2 divide-line overflow-y-auto overscroll-contain border-2 border-line bg-bg-raised"
                >
                  {rows.map((cycle, index) => (
                    <CycleCard key={cycle.id} cycle={cycle} position={index + 1} total={rows.length} verdicts={recommendations.filter((row) => row.cycleId === cycle.id)} />
                  ))}
                </ul>
              </>
            )}
          </section>
        );
      })}
    </main>
  );
}
