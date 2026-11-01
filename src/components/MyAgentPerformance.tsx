import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { RangePill } from "@/components/CollectionChart";
import { PlanVsResultTable } from "@/components/PlanVsResultTable";
import { DEFAULT_RANGE, RANGES, RANGE_MS, type RangeKey } from "@/domain/performance";
import { formatUsd } from "@/domain/financial";
import { CHART_VENUES, venueLineStyles } from "@/domain/chart-colours";
import { myStrategyPerformance } from "@/lib/performance.functions";
import { useAuth } from "@/lib/auth";

const RANGE_KEY = "temp-perf-range";
const DAY = 86_400_000;

function step(pts: { x: number; y: number }[]) {
  return pts.map((p, i) => (i === 0 ? `M${p.x.toFixed(1)},${p.y.toFixed(1)}` : `H${p.x.toFixed(1)}V${p.y.toFixed(1)}`)).join("");
}

/**
 * The signed-in holder's own chart: one line per strategy in its colour,
 * realised P&L plus the open P&L band, live solid and paper dashed. Only the
 * holder's own records; no collection lines.
 */
export function MyAgentPerformance() {
  const { user } = useAuth();
  const fn = useServerFn(myStrategyPerformance);
  const tableId = useId();
  const [range, setRange] = useState<RangeKey>(DEFAULT_RANGE);
  useEffect(() => {
    try {
      const v = window.localStorage.getItem(RANGE_KEY);
      if (v && (RANGES as readonly string[]).includes(v)) setRange(v as RangeKey);
    } catch {
      /* storage unavailable */
    }
  }, []);
  const choose = (r: RangeKey) => {
    setRange(r);
    try {
      window.localStorage.setItem(RANGE_KEY, r);
    } catch {
      /* storage unavailable */
    }
  };
  const q = useQuery({ queryKey: ["perf-strategies", user?.id, range], queryFn: () => fn({ data: { range } }), enabled: !!user, refetchInterval: 30_000, placeholderData: (p) => p });

  const lines = q.data?.lines ?? [];
  // One colour rule for every chart: venue colour, dash and shade within a venue.
  const styles = venueLineStyles(lines.map((l) => ({ id: l.key, venue: l.venue, mode: l.mode })));
  const styleOf = (key: string) => styles.get(key) ?? { colour: "var(--fg-faint)", dash: "", opacity: 1, halo: false };
  const venuesShown = CHART_VENUES.filter((v) => lines.some((l) => l.venue === v.id));
  const W = 720;
  const H = 260;
  const PAD = { top: 14, right: 130, bottom: 30, left: 8 };
  const now = Date.now();
  const t0 = q.data?.startMs ?? now - (RANGE_MS[range] ?? 7 * DAY);
  const t1 = Math.max(now, t0 + 60_000);
  const vals = lines.flatMap((l) => l.line.totals.flatMap((p) => [p.cumUsd, p.realisedUsd]));
  let min = Math.min(0, ...vals);
  let max = Math.max(0, ...vals);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const x = (t: number) => PAD.left + ((Math.min(Math.max(t, t0), t1) - t0) / (t1 - t0)) * iw;
  const y = (v: number) => PAD.top + (1 - (v - min) / (max - min)) * ih;
  const hasData = lines.some((l) => l.line.totals.length > 0);

  return (
    <section className="panel p-3 sm:p-4" aria-labelledby={`${tableId}-h`}>
      <div className="flex items-center justify-between gap-2">
        <h2 id={`${tableId}-h`} className="min-w-0 text-base leading-tight sm:text-xl">My Agent&rsquo;s Performance</h2>
        <div className="shrink-0">
          <RangePill range={range} onChange={choose} venue="none" />
        </div>
      </div>
      <p className="mt-1 text-xs text-ink-muted">History + open P&amp;L of my TEMP Agent&rsquo;s trades, color coded by strategy.</p>

      {q.isLoading && <p className="mt-3 font-mono text-xs text-ink-muted">Reading your record.</p>}
      {q.error && (
        <p role="alert" className="mt-3 font-mono text-xs text-tie">
          {q.error instanceof Error ? q.error.message : "Your performance could not be read."}{" "}
          <button type="button" className="underline" onClick={() => void q.refetch()}>Retry</button>
        </p>
      )}
      {q.data && !hasData && <p className="mt-3 font-mono text-xs text-ink-muted">No trade of yours in this range yet. Paper and live trades appear here as they fill.</p>}

      {hasData && (
        <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 w-full" role="img" aria-label={`P&L by strategy: ${lines.map((l) => `${l.name} ${l.mode} ${formatUsd(l.line.current.cumUsd, true)}`).join("; ")}`}>
          <line x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} stroke="var(--line-soft)" strokeWidth={1} />
          <text x={W - PAD.right + 4} y={y(0) + 3} fontSize={10} fill="var(--fg-faint)" fontFamily="ui-monospace, monospace">$0</text>
          {lines.map((l) => {
            const pts = l.line.totals;
            if (pts.length === 0) return null;
            const total = [...pts.map((p) => ({ x: x(p.atMs), y: y(p.cumUsd) })), { x: x(t1), y: y(l.line.current.cumUsd) }];
            const realised = [...pts.map((p) => ({ x: x(p.atMs), y: y(p.realisedUsd) })), { x: x(t1), y: y(l.line.current.realisedUsd) }];
            // Open P&L band: between realised and realised + open, lighter.
            const band = `${step(realised)}${[...total].reverse().map((p, i) => (i === 0 ? `L${p.x.toFixed(1)},${p.y.toFixed(1)}` : `H${p.x.toFixed(1)}V${p.y.toFixed(1)}`)).join("")}Z`;
            const end = total[total.length - 1]!;
            const st = styleOf(l.key);
            return (
              <g key={l.key}>
                <path d={band} fill={st.colour} fillOpacity={0.15} stroke="none" />
                {st.halo && <path d={step(total)} fill="none" stroke="var(--fg)" strokeOpacity={0.45} strokeWidth={(l.mode === "live" ? 3 : 2) + 2} strokeDasharray={st.dash || undefined} />}
                <path d={step(total)} fill="none" stroke={st.colour} strokeOpacity={st.opacity} strokeWidth={l.mode === "live" ? 3 : 2} strokeDasharray={st.dash || undefined} />
                <text x={end.x + 4} y={end.y + 3} fontSize={10} fill="var(--fg)" fontFamily="ui-monospace, monospace">
                  {formatUsd(l.line.current.cumUsd, true)}
                </text>
              </g>
            );
          })}
          <text x={PAD.left} y={H - 8} fontSize={10} fill="var(--fg-faint)" fontFamily="ui-monospace, monospace">{new Date(t0).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</text>
          <text x={W - PAD.right} y={H - 8} fontSize={10} fill="var(--fg-faint)" textAnchor="end" fontFamily="ui-monospace, monospace">now</text>
        </svg>
      )}

      {lines.length > 0 && (
        <ul className="mt-2 grid gap-1 font-mono text-[11px] sm:grid-cols-2">
          {lines.map((l) => {
            const st = styleOf(l.key);
            return (
            <li key={l.key} className="flex items-center gap-2" data-venue={l.venue}>
              <svg width="28" height="8" aria-hidden="true" className="shrink-0">
                {st.halo && <line x1="0" x2="28" y1="4" y2="4" stroke="var(--fg)" strokeOpacity={0.45} strokeWidth={(l.mode === "live" ? 3 : 2) + 2} strokeDasharray={st.dash || undefined} />}
                <line x1="0" x2="28" y1="4" y2="4" stroke={st.colour} strokeOpacity={st.opacity} strokeWidth={l.mode === "live" ? 3 : 2} strokeDasharray={st.dash || undefined} />
              </svg>
              <span className="min-w-0">
                {l.name} · {CHART_VENUES.find((v) => v.id === l.venue)?.label} · {l.mode === "live" ? "LIVE · real funds" : "PAPER"}: {formatUsd(l.line.current.cumUsd, true)} (realised {formatUsd(l.line.current.realisedUsd, true)}, open {formatUsd(l.line.current.unrealisedUsd, true)}
                {l.line.current.unpriced > 0 ? `, ${l.line.current.unpriced} unpriced and excluded` : ""})
              </span>
            </li>
            );
          })}
        </ul>
      )}
      <p className="mt-1 font-mono text-[10px] text-ink-faint">
        Colour = venue{venuesShown.length > 0 ? ` (${venuesShown.map((v) => v.label).join(", ")})` : ""}; strategies on the same venue differ by dash or shade. Live lines are solid or long-dashed, paper lines always short-dashed. Lighter band = open positions at the latest venue price, estimated. Your own records only.
      </p>

      <PlanVsResultTable />
    </section>
  );
}
