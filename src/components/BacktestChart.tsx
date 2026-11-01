import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import {
  CHART_RANGES,
  filterSeries,
  lineStyles,
  windowSeries,
  type ChartRangeKey,
  type ChartSource,
  type ChartVenue,
} from "@/domain/backtest-chart";
import { CHART_VENUES } from "@/domain/chart-colours";
import { backtestChartSeries } from "@/lib/backtest-chart.functions";

const VENUES: readonly { readonly id: ChartVenue; readonly label: string }[] = CHART_VENUES;
const SOURCES: { id: ChartSource; label: string }[] = [
  { id: "live", label: "Live" },
  { id: "paper", label: "Paper" },
  { id: "backtest", label: "Backtest" },
];
const chip = (on: boolean) => `stencil min-h-11 border-2 border-line px-3 py-2 text-xs ${on ? "accent-fill" : "bg-paper"}`;

function toggle<T>(list: readonly T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

const fmtTime = (t: number, spanMs: number) => {
  const d = new Date(t);
  if (spanMs <= 2 * 86_400_000) return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (spanMs <= 400 * 86_400_000) return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return d.toLocaleDateString(undefined, { year: "2-digit", month: "short" });
};

/** Interactive backtest chart on the Strategies page: saved backtests plus your live and paper fills. */
export function BacktestChart({ defaultVenue = "kraken" }: { defaultVenue?: string }) {
  const read = useServerFn(backtestChartSeries);
  const q = useQuery({ queryKey: ["backtest-chart"], queryFn: () => read(), staleTime: 5 * 60_000 });
  const initialVenue = (VENUES.some((v) => v.id === defaultVenue) ? defaultVenue : "kraken") as ChartVenue;
  const [venues, setVenues] = useState<ChartVenue[]>([initialVenue]);
  const [sources, setSources] = useState<ChartSource[]>(["live", "paper", "backtest"]);
  const [strategies, setStrategies] = useState<string[] | null>(null);
  const [assets, setAssets] = useState<string[] | null>(null);
  const [range, setRange] = useState<ChartRangeKey>("all");
  const [includeExtra, setIncludeExtra] = useState(false);

  const all = q.data?.series ?? [];
  const now = q.data?.nowMs ?? 0;
  const strategyOptions = useMemo(() => [...new Set(all.map((s) => s.strategy))].sort(), [all]);
  const assetOptions = useMemo(() => [...new Set(all.flatMap((s) => s.assets))].sort(), [all]);
  const shown = useMemo(() => {
    const f = filterSeries(all, { strategies, venues, assets, sources, includeExtra });
    return f.map((s) => windowSeries(s, range, now));
  }, [all, strategies, venues, assets, sources, includeExtra, range, now]);
  const drawable = shown.filter((s) => !s.tooLittle);
  const thin = shown.filter((s) => s.tooLittle);
  const styles = lineStyles(drawable);
  const xs = drawable.flatMap((s) => s.points.map((p) => p.t));
  const span = xs.length ? Math.max(...xs) - Math.min(...xs) : 0;
  const shortRange = range === "1h" || range === "4h" || range === "8h" || range === "24h";

  return (
    <section className="panel mt-6 p-4" aria-labelledby="backtest-chart-h">
      <h2 id="backtest-chart-h" className="text-xl">Backtests and results</h2>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        Saved backtests (cumulative net P&L in USD, simulated) next to your own live and paper fills (realised P&L from what the venue reported). A backtest is not a trading record.
      </p>

      <fieldset className="mt-3">
        <legend className="stencil text-xs">Venue</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {VENUES.map((v) => (
            <button key={v.id} type="button" aria-pressed={venues.includes(v.id)} className={venues.includes(v.id) ? `stencil min-h-11 border-2 border-line px-3 py-2 text-xs ${v.id === "user" ? "bg-sunk text-ink" : `venue-selected-${v.id}`}` : chip(false)} onClick={() => setVenues((x) => toggle(x, v.id))}>{v.label}</button>
          ))}
        </div>
      </fieldset>
      <fieldset className="mt-2">
        <legend className="stencil text-xs">Show</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {SOURCES.map((s) => (
            <button key={s.id} type="button" aria-pressed={sources.includes(s.id)} className={chip(sources.includes(s.id))} onClick={() => setSources((x) => toggle(x, s.id))}>{s.label}</button>
          ))}
          <label className="flex min-h-11 items-center gap-2 font-mono text-xs">
            <input type="checkbox" checked={includeExtra} onChange={(e) => setIncludeExtra(e.target.checked)} /> Include the 2026-10-31 review runs
          </label>
        </div>
      </fieldset>
      {strategyOptions.length > 0 && (
        <fieldset className="mt-2">
          <legend className="stencil text-xs">Strategy</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            <button type="button" aria-pressed={strategies === null} className={chip(strategies === null)} onClick={() => setStrategies(null)}>All</button>
            {strategyOptions.map((s) => {
              const on = strategies?.includes(s) ?? false;
              return <button key={s} type="button" aria-pressed={on} className={chip(on)} onClick={() => setStrategies((x) => { const next = toggle(x ?? [], s); return next.length === 0 ? null : next; })}>{s}</button>;
            })}
          </div>
        </fieldset>
      )}
      {assetOptions.length > 0 && (
        <fieldset className="mt-2">
          <legend className="stencil text-xs">Asset</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            <button type="button" aria-pressed={assets === null} className={chip(assets === null)} onClick={() => setAssets(null)}>All</button>
            {assetOptions.map((a) => {
              const on = assets?.includes(a) ?? false;
              return <button key={a} type="button" aria-pressed={on} className={chip(on)} onClick={() => setAssets((x) => { const next = toggle(x ?? [], a); return next.length === 0 ? null : next; })}>{a}</button>;
            })}
          </div>
        </fieldset>
      )}
      <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Time range">
        {CHART_RANGES.map((r) => (
          <button key={r.key} type="button" aria-pressed={range === r.key} className={chip(range === r.key)} onClick={() => setRange(r.key)}>{r.label}</button>
        ))}
      </div>
      {shortRange && <p className="mt-2 font-mono text-xs text-ink-muted">Short ranges show the most recent {range} of each backtest (its own last data point) and of your live and paper fills up to now.</p>}

      {q.isLoading && <p className="mt-3 font-mono text-xs">Loading.</p>}
      {q.isError && <p className="mt-3 font-mono text-xs">The chart could not be read: {(q.error as Error).message}</p>}
      {q.data && drawable.length === 0 && <p className="mt-3 border-2 border-line p-2 font-mono text-xs">Nothing to draw for these filters and this range.</p>}
      {drawable.length > 0 && (
        <div className="mt-3 h-72 w-full sm:h-96">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart margin={{ top: 8, right: 8, bottom: 8, left: 0 }}>
              <CartesianGrid stroke="var(--line-soft)" strokeDasharray="2 4" />
              <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} scale="time" tickFormatter={(t: number) => fmtTime(t, span)} stroke="var(--fg-muted)" fontSize={11} allowDuplicatedCategory={false} />
              <YAxis dataKey="pnl" stroke="var(--fg-muted)" fontSize={11} width={52} tickFormatter={(v: number) => `$${v}`} />
              <ReferenceLine y={0} stroke="var(--line)" />
              <Tooltip
                labelFormatter={(t: number) => new Date(t).toLocaleString()}
                formatter={(v: number, name: string) => [`$${v.toFixed(2)}`, name]}
                contentStyle={{ background: "var(--bg-raised)", border: "2px solid var(--line)", fontFamily: "var(--font-mono, monospace)", fontSize: 11 }}
              />
              {drawable.flatMap((s) => {
                const st = styles.get(s.id)!;
                const data = s.points as { t: number; pnl: number }[];
                const line = <Line key={s.id} data={data} dataKey="pnl" name={s.label} type="linear" dot={false} isAnimationActive={false} stroke={st.colour} strokeDasharray={st.dash} strokeOpacity={st.opacity} strokeWidth={2} />;
                // Robinhood yellow gets a thin dark outline so it reads on paper; the outline has no tooltip entry.
                return st.halo
                  ? [<Line key={`${s.id}:halo`} data={data} dataKey="pnl" name={`${s.label} `} legendType="none" tooltipType="none" type="linear" dot={false} activeDot={false} isAnimationActive={false} stroke="var(--fg)" strokeDasharray={st.dash} strokeOpacity={0.45} strokeWidth={4} />, line]
                  : [line];
              })}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      {drawable.length > 0 && (
        <ul className="mt-3 grid gap-1 font-mono text-xs sm:grid-cols-2" aria-label="Legend">
          {drawable.map((s) => {
            const st = styles.get(s.id)!;
            return (
              <li key={s.id} className="flex items-center gap-2 break-words" data-venue={s.venue}>
                <svg width="28" height="10" aria-hidden="true" className="shrink-0">
                  {st.halo && <line x1="0" y1="5" x2="28" y2="5" stroke="var(--fg)" strokeDasharray={st.dash} strokeOpacity={0.45} strokeWidth="5" />}
                  <line x1="0" y1="5" x2="28" y2="5" stroke={st.colour} strokeDasharray={st.dash} strokeOpacity={st.opacity} strokeWidth="3" />
                </svg>
                <span>{s.label} · {VENUES.find((v) => v.id === s.venue)?.label}{s.source === "backtest" ? " · backtest" : ""}</span>
              </li>
            );
          })}
        </ul>
      )}
      {thin.length > 0 && (
        <p className="mt-2 font-mono text-xs text-ink-muted">Too little data in this range for: {thin.map((s) => s.label).join("; ")}.</p>
      )}
    </section>
  );
}
