import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { readBacktest } from "@/lib/kalshi.functions";

const usd = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (ms: number | null) => (ms === null ? "unknown" : new Date(ms).toISOString().slice(0, 10));

/** A labelled BACKTEST: equity curve, win rate, max drawdown and trade count. Never mixed with real or paper records. */
export function BacktestPanel({ kind, title }: { kind: "short" | "kalshi_perps"; title: string }) {
  const read = useServerFn(readBacktest);
  const q = useQuery({ queryKey: ["backtest", kind], queryFn: () => read({ data: { kind } }), staleTime: 10 * 60_000 });
  const s = q.data?.summary;
  const pts = s?.equity ?? [];
  const w = 600;
  const h = 140;
  const ys = pts.map((p) => p.usd);
  const minY = Math.min(0, ...ys);
  const maxY = Math.max(0, ...ys);
  const t0 = pts[0]?.t ?? 0;
  const t1 = pts.at(-1)?.t ?? 1;
  const x = (t: number) => (t1 === t0 ? 0 : Math.round(((t - t0) / (t1 - t0)) * w));
  const y = (v: number) => Math.round(h - ((v - minY) / Math.max(maxY - minY, 1e-9)) * h);
  const path = pts.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t)},${y(p.usd)}`).join(" ");
  return (
    <section className="panel mt-6 p-4" aria-labelledby={`bt-${kind}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`bt-${kind}`} className="text-base">{title}</h2>
        <span className="stencil border-2 border-line bg-sunk px-2 py-0.5 text-[10px]">BACKTEST · simulation, not a trading record</span>
      </div>
      {q.isLoading && <p className="mt-2 font-mono text-xs text-ink-muted">Running the backtest over stored candles.</p>}
      {q.error && <p className="mt-2 font-mono text-xs text-tie">{q.error instanceof Error ? q.error.message : "The backtest could not be read."}</p>}
      {q.data === null && <p className="mt-2 font-mono text-xs text-ink-muted">Not enough stored history yet. The per-minute job is filling hourly candles back to Oct 2024; try again shortly.</p>}
      {s && (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-xs sm:grid-cols-4">
            <dt className="text-ink-muted">Trades</dt><dd>{s.trades}</dd>
            <dt className="text-ink-muted">Win rate</dt><dd>{s.winRate === null ? "n/a" : `${(s.winRate * 100).toFixed(1)}%`}</dd>
            <dt className="text-ink-muted">Net P&amp;L</dt><dd>{usd(s.netPnlUsd)}</dd>
            <dt className="text-ink-muted">Max drawdown</dt><dd>{usd(-s.maxDrawdownUsd)}</dd>
          </dl>
          <p className="mt-1 font-mono text-[11px] text-ink-muted">
            {day(s.fromMs)} to {day(s.toMs)} · {q.data?.candles.toLocaleString()} hourly candles · computed {q.data?.computedAt.slice(0, 16).replace("T", " ")} UTC
          </p>
          {pts.length > 1 && (
            <svg viewBox={`0 0 ${w} ${h}`} className="mt-3 h-36 w-full border-2 border-line bg-raised" role="img" aria-label={`Backtest equity curve ending at ${usd(s.netPnlUsd)}`} preserveAspectRatio="none">
              <line x1={0} x2={w} y1={y(0)} y2={y(0)} className="stroke-line-soft" strokeWidth={1} />
              <path d={path} fill="none" className="stroke-fg" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            </svg>
          )}
          <ul className="mt-2 list-disc pl-5 text-[11px] text-ink-muted">
            {s.assumptions.map((a) => <li key={a}>{a}</li>)}
            <li>By coin: {Object.entries(s.byPair).map(([k, v]) => `${k} ${v.trades} trades ${usd(v.netPnlUsd)}`).join(" · ") || "none"}. Exits: {Object.entries(s.reasons).map(([k, v]) => `${k.replace("_", " ")} ${v}`).join(", ") || "none"}.</li>
          </ul>
        </>
      )}
    </section>
  );
}
