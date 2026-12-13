import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { ageLabel } from "@/domain/offered-strategy";
import { THINK_TANK_STAGES, stageLabel, validateLiveIndicatorScorecard, type LiveIndicatorScorecard, type StageMap } from "@/domain/muse-qc";
import { listThinkTankReports } from "@/lib/think-tank-reports.functions";

export const Route = createFileRoute("/_authenticated/think-tank-reports")({
  head: () => ({
    meta: [
      { title: "Think Tank cycle reports: TEMP Agency" },
      { name: "description", content: "Bell-anchored Think Tank cycle reports for staff and holders with at least 10 TEMP NFTs." },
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

interface CurrentOffer {
  findingKey: string;
  title: string;
  offeredAt: string;
  ageMs: number;
  timeframeMinutes: number;
}

function CurrentOffers({ rows }: { rows: CurrentOffer[] }) {
  return (
    <section className="mt-4 border-2 border-line bg-bg-raised p-3">
      <h2 className="text-lg">Current live strategy</h2>
      <p className="mt-1 text-sm text-ink-muted">
        The latest Chief pass inside its timeframe. The next bell moves the previous one to the
        backtesting archive. Past the timeframe, it goes to the historical record. This view does
        not place an order.
      </p>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm">No current offer.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {rows.map((row) => (
            <li key={row.findingKey} className="font-mono text-xs">
              {row.title} · offered {row.offeredAt} · age {ageLabel(row.ageMs)} · {row.timeframeMinutes}m window
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ThinkTankReportsPage() {
  const load = useServerFn(listThinkTankReports);
  const report = useQuery({ queryKey: ["think-tank-reports"], queryFn: () => load(), refetchInterval: 15_000 });
  if (report.isLoading) return <main className="mx-auto max-w-6xl px-4 py-6 font-mono text-xs text-ink-muted">Reading cycle reports.</main>;
  if (report.isError) return <NotFoundLike />;
  const cycles = (report.data?.cycles ?? []) as CycleView[];
  const recommendations = (report.data?.recommendations ?? []) as RecommendationView[];
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-[clamp(1.5rem,7vw,1.875rem)]">Think Tank cycle reports</h1>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        Two scans a day, starting 10 minutes before the London and New York bells. Researcher, Fact
        Checker, QC, Chief of Staff, then Senior Technical Analyst 1. The Senior Technical Advisor
        reviews externally. A Chief pass is the current live strategy until the next one, or until
        its timeframe ends. Informational only. Nothing here places an order.
      </p>
      <CurrentOffers rows={(report.data?.current ?? []) as CurrentOffer[]} />
      <ul className="mt-6 space-y-4">
        {cycles.map((cycle) => {
          const verdicts = recommendations.filter((row) => row.cycleId === cycle.id);
          return (
            <li key={cycle.id} className="border-2 border-line bg-bg-raised p-3">
              <p className="font-mono text-xs text-ink-muted">{cycle.scheduledFor} · {cycle.status}</p>
              <h2 className="mt-1 text-lg">{cycle.slotKey}</h2>
              {cycle.reportSummary ? <p className="mt-1 text-sm">{cycle.reportSummary}</p> : null}
              <ol className="mt-3 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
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
        })}
      </ul>
      {cycles.length === 0 ? <p className="mt-4 text-sm">No cycle has been recorded yet.</p> : null}
    </main>
  );
}
