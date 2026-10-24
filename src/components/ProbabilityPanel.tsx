import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import type { TradeStats } from "@/domain/probability";
import { readProbability } from "@/lib/probability.functions";
import { Term } from "@/components/Term";
import { useAuth } from "@/lib/auth";

type Kind = "reentry" | "pullback" | "short" | "kalshi_perps" | "hedge_point_flow";

const pct = (v: number | null | undefined, d = 1) => (v === null || v === undefined ? "n/a" : `${(v * 100).toFixed(d)}%`);
const usd = (v: number | null | undefined) =>
  v === null || v === undefined ? "n/a" : `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(v) < 0.01 && v !== 0 ? 4 : 2 })}`;
const day = (ms: number | null) => (ms === null ? "unknown" : new Date(ms).toISOString().slice(0, 10));

function StatsRow({ label, s }: { label: string; s: TradeStats }) {
  return (
    <tr className="border-b border-line-soft">
      <td className="py-1 pr-2">{label}</td>
      <td className="py-1 pr-2 tabular-nums">{s.trades}</td>
      <td className="py-1 pr-2 tabular-nums">{pct(s.winRate)}</td>
      <td className="py-1 pr-2 tabular-nums">{usd(s.expectancyUsd)}</td>
      <td className="py-1 pr-2 tabular-nums">{s.profitFactor ?? "n/a"}</td>
      <td className="py-1 tabular-nums">{usd(-s.maxDrawdownUsd)}</td>
    </tr>
  );
}

export function StatsTable({ rows }: { rows: readonly [string, TradeStats][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="mt-2 w-full min-w-[28rem] font-mono text-[11px]">
        <thead>
          <tr className="border-b-2 border-line text-left text-ink-muted">
            <th className="py-1 pr-2 font-normal">Set</th>
            <th className="py-1 pr-2 font-normal">Trades (n)</th>
            <th className="py-1 pr-2 font-normal"><Term name="Expectancy / win rate">Win rate</Term></th>
            <th className="py-1 pr-2 font-normal"><Term name="Expectancy / win rate">Expectancy</Term></th>
            <th className="py-1 pr-2 font-normal"><Term name="Profit factor">PF</Term></th>
            <th className="py-1 font-normal"><Term name="Drawdown">Max DD</Term></th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([k, s]) => <StatsRow key={k} label={k} s={s} />)}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The probability model for a strategy: walk-forward, Monte Carlo, regimes and
 * historical analogues. Plain statistics of past data, labelled as such, with
 * sample sizes everywhere. Never a guarantee.
 */
export function ProbabilityPanel({ kind, title }: { kind: Kind; title: string }) {
  const read = useServerFn(readProbability);
  const { user, ready } = useAuth();
  const q = useQuery({ queryKey: ["probability", kind], queryFn: () => read({ data: { kind } }), enabled: ready && !!user, staleTime: 15 * 60_000, retry: 1 });
  const r = q.data;
  const mc = r?.monteCarlo;
  const w = 600, h = 140;
  const ys = (mc?.curves ?? []).flatMap((c) => [c.p5, c.p95]);
  const minY = Math.min(mc?.floorUsd ?? 0, ...ys);
  const maxY = Math.max(mc?.startEquityUsd ?? 1, ...ys);
  const x = (d: number) => Math.round((d / 90) * w);
  const y = (v: number) => Math.round(h - ((v - minY) / Math.max(maxY - minY, 1e-9)) * h);
  const line = (k: "p5" | "p50" | "p95") => (mc?.curves ?? []).map((c, i) => `${i ? "L" : "M"}${x(c.day)},${y(c[k])}`).join(" ");
  return (
    <section className="panel mt-6 p-4" aria-labelledby={`prob-${kind}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`prob-${kind}`} className="text-base">{title}</h2>
        <span className="stencil border-2 border-line bg-sunk px-2 py-0.5 text-[10px]">PROBABILITY MODEL · statistics of past data, not a guarantee</span>
      </div>
      {q.isLoading && <p className="mt-2 font-mono text-xs text-ink-muted">Replaying the full stored history and running 5,000 resamples. This can take a minute the first time.</p>}
      {q.error && (
        <p className="mt-2 font-mono text-xs text-tie">
          {q.error instanceof Error ? q.error.message : "The model could not run."}{" "}
          <button type="button" className="underline" onClick={() => void q.refetch()}>Retry</button>
        </p>
      )}
      {r && mc && (
        <>
          <p className="mt-2 font-mono text-[11px] text-ink-muted">
            History: {r.history.map((hh) => `${hh.pair} ${hh.candles.toLocaleString()} hourly candles since ${day(hh.from)}`).join(" · ")}. Computed {r.computedAt.slice(0, 16).replace("T", " ")} UTC.
          </p>

          <h3 className="mt-4 stencil text-xs">Backtest and <Term name="Out-of-sample / walk-forward">walk-forward</Term></h3>
          <StatsTable
            rows={[
              [`Full history (${day(r.backtest.fromMs)} to ${day(r.backtest.toMs)})`, r.backtest],
              ...(r.walkForward
                ? ([
                    [`In-sample (train ${r.walkForward.trainDays}d windows; they overlap, so trades repeat)`, r.walkForward.inSample],
                    [`Out-of-sample (test ${r.walkForward.testDays}d, never seen in training)`, r.walkForward.outOfSample],
                  ] as [string, TradeStats][])
                : []),
            ]}
          />
          {r.walkForward && (
            <p className="mt-1 font-mono text-[11px] text-ink-muted">
              {r.walkForward.windows.length} rolling windows; each picks the best of {r.walkForward.variants.join(", ")} on its training year, then is judged only on the next {r.walkForward.testDays} days.
            </p>
          )}

          <h3 className="mt-4 stencil text-xs">Monte Carlo ({mc.resamples.toLocaleString()} block-bootstrap resamples of {mc.sampleTrades.toLocaleString()} trades)</h3>
          {mc.curves.length === 0 ? (
            <p className="mt-1 font-mono text-xs text-ink-muted">Not enough backtest trades to resample (n={mc.sampleTrades}; 10 needed).</p>
          ) : (
            <>
              <svg viewBox={`0 0 ${w} ${h}`} className="mt-2 h-36 w-full border-2 border-line bg-raised" role="img" aria-label="Monte Carlo equity percentiles over 90 days" preserveAspectRatio="none">
                <line x1={0} x2={w} y1={y(mc.floorUsd)} y2={y(mc.floorUsd)} stroke="var(--color-tie)" strokeDasharray="4 4" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                <line x1={0} x2={w} y1={y(mc.startEquityUsd)} y2={y(mc.startEquityUsd)} stroke="var(--line-soft)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                <path d={line("p5")} fill="none" stroke="var(--fg-muted)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
                <path d={line("p50")} fill="none" stroke="var(--fg)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
                <path d={line("p95")} fill="none" stroke="var(--fg-muted)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
              </svg>
              <p className="mt-1 font-mono text-[11px] text-ink-muted">
                5th, 50th and 95th percentile equity over 90 days from ${mc.startEquityUsd} (dashed: ${mc.floorUsd} minimum balance), at {mc.tradesPerDay} trades a day.
              </p>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-xs sm:grid-cols-4">
                <dt className="text-ink-muted">P(loss) 30 days</dt><dd>{pct(mc.pLoss30)}</dd>
                <dt className="text-ink-muted">P(loss) 90 days</dt><dd>{pct(mc.pLoss90)}</dd>
                <dt className="text-ink-muted">P(hit the floor) 90d</dt><dd>{pct(mc.pFloor90)}</dd>
                <dt className="text-ink-muted">Max DD p5 / p50 / p95</dt><dd>{mc.maxDrawdown ? `${usd(mc.maxDrawdown.p5)} / ${usd(mc.maxDrawdown.p50)} / ${usd(mc.maxDrawdown.p95)}` : "n/a"}</dd>
              </dl>
            </>
          )}
          {mc.priceReturn90 && (
            <p className="mt-1 font-mono text-[11px] text-ink-muted">
              Price itself (BTC, {mc.priceReturn90.bars.toLocaleString()} daily returns resampled): 90-day return p5 {pct(mc.priceReturn90.p5)}, p50 {pct(mc.priceReturn90.p50)}, p95 {pct(mc.priceReturn90.p95)}; P(down) {pct(mc.priceReturn90.pDown)}.
            </p>
          )}

          <h3 className="mt-4 stencil text-xs"><Term name="Regime">Regimes</Term> at entry</h3>
          <StatsTable rows={[...Object.entries(r.regimes.volatility), ...Object.entries(r.regimes.trend), ...Object.entries(r.regimes.gamma ?? {})]} />

          <h3 className="mt-4 stencil text-xs"><Term name="Pattern analogues (kNN)">Historical analogues</Term> for the current setup</h3>
          {r.analogues.length === 0 ? (
            <p className="mt-1 font-mono text-xs text-ink-muted">Not enough stored history to find analogues.</p>
          ) : (
            <ul className="mt-2 space-y-1 font-mono text-[11px]">
              {r.analogues.map((a) => (
                <li key={a.pair}>
                  {a.pair} ({a.side}, stop {a.stopPct.toFixed(2)}%, target {a.targetPct.toFixed(2)}%, {a.horizonBars}h): P(TP before SL) {pct(a.pTpFirst)}
                  {a.pCi ? ` (95% CI ${pct(a.pCi[0], 0)} to ${pct(a.pCi[1], 0)})` : ""}, expected {a.expectedR === null ? "n/a" : `${a.expectedR.toFixed(2)}R`}
                  {a.rCi ? ` (${a.rCi[0].toFixed(2)} to ${a.rCi[1].toFixed(2)})` : ""}, P(up) {pct(a.pUp)} · n={a.k} of {a.candidates.toLocaleString()} windows ({a.tp} TP, {a.sl} SL, {a.timeout} neither)
                </li>
              ))}
            </ul>
          )}
          <ul className="mt-3 list-disc pl-5 text-[11px] text-ink-muted">
            {r.notes.map((n) => <li key={n}>{n}</li>)}
          </ul>
        </>
      )}
    </section>
  );
}
