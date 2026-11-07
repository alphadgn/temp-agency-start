import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { VenueChip } from "@/components/VenueSurface";
import { readPaperTournament } from "@/lib/tournament.functions";
import { PREDICTION_OFF_TEXT, REAL_STAKE_USD } from "@/domain/paper-tournament";
import { Link } from "@tanstack/react-router";
import { CHART_VENUES, chartVenueOf, venueLineStyles } from "@/domain/chart-colours";
import { THINK_TANK_NAME } from "@/domain/think-tank";
import { setupVisible } from "@/domain/trading-type";
import { useTradingTypeFilter } from "@/components/useTradingType";

const money = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "n/a" : `${v < 0 ? "-" : ""}$${Math.abs(v).toFixed(2)}`);
const pct = (v: number | null | undefined) => (v === null || v === undefined ? "n/a" : `${(v * 100).toFixed(1)}%`);
const when = (s: string | null | undefined) => (s ? new Date(s).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "never");

const GATE_CLASS: Record<string, string> = {
  not_enough: "bg-sunk",
  screen_failing: "bg-tie text-paper",
  provisional: "bg-lime",
  failing: "bg-tie text-paper",
  passing: "bg-amber",
  playbook: "bg-on text-paper",
};

/** The founder's paper tournament: each Think Tank setup's own sub-budget and P&L, from simulated fills on real market data. */
export function PaperTournamentPanel() {
  const read = useServerFn(readPaperTournament);
  const q = useQuery({ queryKey: ["paper-tournament"], queryFn: () => read(), refetchInterval: 60_000, retry: false });
  const [showRetired, setShowRetired] = useState(false);
  const [filter] = useTradingTypeFilter();
  const data = q.data;
  const rows = useMemo(
    () => (data?.candidates ?? []).filter((c) => (showRetired || c.status === "running") && setupVisible(c.name, filter)),
    [data, showRetired, filter],
  );

  const chart = useMemo(() => {
    const cs = (data?.candidates ?? []).filter((c) => c.curve.length > 0 && setupVisible(c.name, filter));
    const ts = [...new Set(cs.flatMap((c) => c.curve.map((p) => p.t)))].sort((a, b) => a - b);
    const last: Record<string, number> = {};
    return {
      series: cs,
      points: ts.map((t) => {
        const row: Record<string, number> = { t };
        for (const c of cs) {
          const p = c.curve.filter((x) => x.t <= t).at(-1);
          if (p) last[c.id] = p.v;
          if (last[c.id] !== undefined) row[c.id] = last[c.id]!;
        }
        return row;
      }),
    };
  }, [data, filter]);

  if (q.isLoading) return <section className="panel mt-6 p-4" aria-label="Paper tournament"><h2 className="text-xl">{THINK_TANK_NAME}</h2><p className="mt-2 text-sm">Loading.</p></section>;
  if (q.isError) return <section className="panel mt-6 p-4" aria-label="Paper tournament"><h2 className="text-xl">{THINK_TANK_NAME}</h2><p className="mt-2 text-sm">Could not load the tournament: {(q.error as Error).message}</p></section>;
  if (!data?.account) {
    return (
      <section className="panel mt-6 p-4" aria-label="Paper tournament">
        <h2 className="text-xl">{THINK_TANK_NAME}</h2>
        <p className="mt-2 text-sm">No paper tournament runs on your account. It is a forward test on a separate $10,000 paper account; it never uses real funds.</p>
      </section>
    );
  }
  const a = data.account;
  const logRows = data.log.filter((l) => ["retired", "replaced", "challenger", "retuned", "returned", "promoted", "renamed", "paused", "resumed"].includes(l.kind));
  // One colour rule for every chart: venue colour, dash and shade within a venue. Every line here is paper (the panel says so), so the first per venue is drawn solid.
  const lineStyle = venueLineStyles(chart.series.map((c) => ({ id: c.id, venue: chartVenueOf({ venue: c.venue }), mode: "live" as const })));

  return (
    <section className="panel mt-6 p-4" aria-label="Paper tournament" id="paper-tournament">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl">{THINK_TANK_NAME}</h2>
        <span className="stencil border-2 border-line bg-sev-paper px-2 py-0.5 text-[10px] text-paper">PAPER · separate from live funds</span>
      </div>
      <p className="mt-1 max-w-3xl text-sm">
        Each Think Tank setup trades its own share of a $10,000 paper account. Kraken limits fill only when real trades go through the price; taker fills walk Kraken's real order book at your real fee tier; Kalshi buys at the real best ask within its depth, with the real fee. Your Pause and Stop do not halt it; it never places a live order. The trading-type filter above hides setups that are a different style or instrument.
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-xs sm:grid-cols-6">
        <dt className="text-ink-muted">Paper total</dt><dd>{money(a.totalUsd)}</dd>
        <dt className="text-ink-muted">Started with</dt><dd>{money(a.startingUsd)}</dd>
        <dt className="text-ink-muted">Realised net</dt><dd>{money(a.realisedUsd)}</dd>
        <dt className="text-ink-muted">Reserve</dt><dd>{money(a.reserveUsd)}</dd>
        <dt className="text-ink-muted">Started</dt><dd>{when(a.startedAt)}</dd>
        <dt className="text-ink-muted">Last run</dt><dd>{when(a.lastTickAt)}</dd>
      </dl>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[860px] border-collapse font-mono text-xs">
          <thead>
            <tr className="border-b-2 border-line text-left">
              <th className="py-1 pr-2">Think Tank setup</th><th className="pr-2">Budget</th><th className="pr-2">Trades</th><th className="pr-2">Net</th><th className="pr-2">PF</th><th className="pr-2">Win rate</th><th className="pr-2">Max drawdown</th><th className="pr-2">Real-account view</th><th className="pr-2">Gate</th><th className="pr-2">Days</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} aria-disabled={c.off || undefined} className={`border-b border-line-soft align-top ${c.status === "retired" ? "text-ink-muted" : ""} ${c.off ? "bg-sunk text-ink-faint" : ""}`}>
                <td className="py-1 pr-2">
                  <span className={c.off ? "opacity-50 grayscale" : ""}><VenueChip venue={c.venue} className="mr-1" /></span>
                  <span>{c.name}</span>
                  {c.status === "retired" && <span className="stencil ml-1 border border-line px-1 text-[9px]">RETIRED</span>}
                  {c.off && <span className="stencil ml-1 border border-line px-1 text-[9px]">OFF</span>}
                  {c.off ? (
                    <div className="text-[10px] text-ink-muted">
                      {PREDICTION_OFF_TEXT}.{" "}
                      <Link to="/strategy/$venue/$category" params={{ venue: "kalshi", category: "prediction" }} hash="prediction-betting" className="underline">Turn it on</Link>. Budget reserved: {money(c.budgetUsd)}.
                    </div>
                  ) : (
                    <div className="text-[10px] text-ink-muted">{c.open} open · {c.pending} resting · {c.missed} missed limits · free {money(c.freeCashUsd)}</div>
                  )}
                </td>
                <td className="pr-2">{money(c.initialBudgetUsd)}</td>
                <td className="pr-2">{c.stats.trades}</td>
                <td className={`pr-2 ${c.stats.netUsd < 0 ? "text-tie" : ""}`}>{money(c.stats.netUsd)}</td>
                <td className="pr-2">{c.stats.profitFactor ?? "n/a"}</td>
                <td className="pr-2">{pct(c.stats.winRate)}</td>
                <td className="pr-2">{money(c.stats.maxDrawdownUsd)} ({pct(c.stats.drawdownShare)} of budget, limit 8.5%)</td>
                <td className="pr-2">{money(c.realAccount.scaledDrawdownUsd)} at ${REAL_STAKE_USD} vs {money(c.realAccount.limitUsd)} {c.realAccount.fits ? "fits" : "exceeds"}</td>
                <td className="pr-2"><span className={`stencil inline-block border border-line px-1 text-[9px] ${c.off ? "bg-sunk" : GATE_CLASS[c.gate.state] ?? ""}`}>{c.off ? "Off" : c.gate.label}</span>{c.gate.reasons.length > 0 && <div className="text-[10px]">{c.gate.reasons.join("; ")}</div>}</td>
                <td className="pr-2">{c.stats.daysRunning}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <label className="mt-2 inline-flex items-center gap-2 text-xs">
        <input type="checkbox" checked={showRetired} onChange={(e) => setShowRetired(e.target.checked)} /> Show retired Think Tank setups
      </label>

      <h3 className="stencil mt-4 text-sm">Net per Think Tank setup (closed trades)</h3>
      {chart.points.length === 0 ? (
        <p className="mt-1 text-sm">No closed paper trades yet, so there is no line to draw.</p>
      ) : (
        <div className="mt-2 h-64 w-full">
          <ResponsiveContainer>
            <LineChart data={chart.points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid stroke="var(--line-soft)" strokeDasharray="3 3" />
              <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} tickFormatter={(t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" })} stroke="var(--fg-muted)" fontSize={10} />
              <YAxis stroke="var(--fg-muted)" fontSize={10} tickFormatter={(v: number) => `$${v}`} width={48} />
              <Tooltip formatter={(v: number, k: string) => [money(v), chart.series.find((c) => c.id === k)?.name ?? k]} labelFormatter={(t: number) => new Date(t).toLocaleString()} />
              {chart.series.map((c) => {
                const st = lineStyle.get(c.id)!;
                return <Line key={c.id} dataKey={c.id} name={c.name} stroke={st.colour} strokeOpacity={st.opacity} strokeDasharray={st.dash} dot={false} strokeWidth={2} isAnimationActive={false} connectNulls />;
              })}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      {chart.points.length > 0 && (
        <ul className="mt-2 grid gap-1 font-mono text-xs sm:grid-cols-2" aria-label="Think Tank setup lines">
          {chart.series.map((c) => {
            const st = lineStyle.get(c.id)!;
            const v = chartVenueOf({ venue: c.venue });
            return (
              <li key={c.id} className="flex items-center gap-2" data-venue={v}>
                <svg width="28" height="10" aria-hidden="true" className="shrink-0">
                  {st.halo && <line x1="0" y1="5" x2="28" y2="5" stroke="var(--fg)" strokeDasharray={st.dash} strokeOpacity={0.45} strokeWidth="5" />}
                  <line x1="0" y1="5" x2="28" y2="5" stroke={st.colour} strokeDasharray={st.dash} strokeOpacity={st.opacity} strokeWidth="3" />
                </svg>
                <span>{c.name} · {CHART_VENUES.find((x) => x.id === v)?.label} · PAPER</span>
              </li>
            );
          })}
        </ul>
      )}

      <h3 className="stencil mt-4 text-sm">Think Tank log</h3>
      {logRows.length === 0 ? (
        <p className="mt-1 text-sm">None yet. A Think Tank setup is retired after 10 losing trades while its net is below $0, and replaced at once by a challenger.</p>
      ) : (
        <ul className="mt-1 space-y-1 font-mono text-xs">
          {logRows.slice(0, 30).map((l, i) => <li key={i}><span className="text-ink-muted">{when(l.at)}</span> {l.detail}</li>)}
        </ul>
      )}

      <h3 className="stencil mt-4 text-sm">Latest paper fills</h3>
      {data.fills.length === 0 ? (
        <p className="mt-1 text-sm">No paper fills yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="mt-1 w-full min-w-[640px] border-collapse font-mono text-xs">
            <thead><tr className="border-b-2 border-line text-left"><th className="py-1 pr-2">When</th><th className="pr-2">Think Tank setup</th><th className="pr-2">Market</th><th className="pr-2">State</th><th className="pr-2">Price</th><th className="pr-2">Net</th></tr></thead>
            <tbody>
              {data.fills.map((f) => (
                <tr key={f.id} className="border-b border-line-soft align-top">
                  <td className="py-1 pr-2">{when(f.at)}</td>
                  <td className="pr-2"><VenueChip venue={f.venue} className="mr-1" />{f.candidate}</td>
                  <td className="pr-2">{f.instrument}{f.side && f.side !== "long" ? ` ${f.side.toUpperCase()}` : ""}</td>
                  <td className="pr-2">{f.status === "pending" ? "limit resting" : f.status === "missed" ? "limit missed" : f.status}{f.exitReason ? ` · ${f.exitReason}` : ""}</td>
                  <td className="pr-2">{f.status === "pending" || f.status === "missed" ? `limit ${f.limitPrice}` : `${f.entryPrice ?? "n/a"}${f.exitPrice !== null ? ` to ${f.exitPrice}` : ""}`}</td>
                  <td className="pr-2">{f.netUsd === null ? "open" : money(f.netUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
