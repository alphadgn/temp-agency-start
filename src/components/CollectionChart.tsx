import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import {
  DEFAULT_RANGE,
  RANGES,
  RANGE_MS,
  type LineId,
  type PerfLine,
  type PerfMarker,
  type RangeKey,
} from "@/domain/performance";
import { formatUsd } from "@/domain/fills";
import { myPerformance, publicPerformance } from "@/lib/performance.functions";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";

/**
 * Collection performance. Inline SVG, step lines, same style as PnlChart.
 * LIVE lines: solid, thick, saturated. PAPER lines: dashed, muted. Every line
 * is also labelled, so colour is never the only cue. Fills are markers:
 * filled dot = LIVE, hollow dot = PAPER.
 */

interface Style {
  label: string;
  mode: "paper" | "live";
  color: string;
  dash?: string;
  width: number;
}

const STYLE: Record<LineId, Style> = {
  collection_paper: { label: "Collection training", mode: "paper", color: "#8a909b", dash: "6 5", width: 2 },
  kraken_live: { label: "Kraken", mode: "live", color: "#7b3fe4", width: 3.5 },
  robinhood_live: { label: "Robinhood", mode: "live", color: "#00c805", width: 3.5 },
  mine_paper: { label: "My agents", mode: "paper", color: "#9bbf2a", dash: "2 5", width: 2 },
  mine_live: { label: "My agents", mode: "live", color: "#f0a020", width: 3.5 },
};

const RANGE_KEY = "temp-perf-range";
const DAY = 86_400_000;

function readRange(): RangeKey {
  try {
    const v = window.localStorage.getItem(RANGE_KEY);
    if (v && (RANGES as readonly string[]).includes(v)) return v as RangeKey;
  } catch {
    // storage unavailable
  }
  return DEFAULT_RANGE;
}

function step(pts: { x: number; y: number }[]) {
  return pts
    .map((p, i) => (i === 0 ? `M${p.x.toFixed(1)},${p.y.toFixed(1)}` : `H${p.x.toFixed(1)}V${p.y.toFixed(1)}`))
    .join("");
}

function axisLabel(t: number, spanMs: number) {
  const d = new Date(t);
  if (spanMs <= DAY) return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (spanMs <= 3 * DAY)
    return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  if (spanMs <= 400 * DAY) return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short" });
}

export function CollectionChart() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const getPublic = useServerFn(publicPerformance);
  const getMine = useServerFn(myPerformance);
  const tableId = useId();
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverAt, setHoverAt] = useState<number | null>(null);
  const [pinned, setPinned] = useState<{ line: LineId; m: PerfMarker } | null>(null);
  const [range, setRangeState] = useState<RangeKey>(DEFAULT_RANGE);

  useEffect(() => setRangeState(readRange()), []);
  const setRange = (r: RangeKey) => {
    setRangeState(r);
    setPinned(null);
    try {
      window.localStorage.setItem(RANGE_KEY, r);
    } catch {
      // storage unavailable
    }
  };

  const pub = useQuery({
    queryKey: ["perf-public", range],
    queryFn: () => getPublic({ data: { range } }),
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
    placeholderData: (prev) => prev,
  });
  const mine = useQuery({
    queryKey: ["perf-mine", user?.id, range],
    queryFn: () => getMine({ data: { range } }),
    enabled: !!user,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
    placeholderData: (prev) => prev,
  });

  // Instant refetch: the holder's own record, plus the public aggregate broadcast.
  useEffect(() => {
    const refetch = () => {
      void qc.invalidateQueries({ queryKey: ["perf-public"] });
      void qc.invalidateQueries({ queryKey: ["perf-mine"] });
    };
    // The public aggregate is cached ~10s server-side; refetch after it expires too.
    const later = () => {
      refetch();
      window.setTimeout(refetch, 10_500);
    };
    const pubCh = supabase.channel("perf-public").on("broadcast", { event: "fill" }, later).subscribe();
    const own = user
      ? supabase
          .channel(`perf-${user.id}`)
          .on(
            "postgres_changes",
            { event: "INSERT", schema: "public", table: "employment_events", filter: `user_id=eq.${user.id}` },
            (p) => {
              if ((p.new as { type?: string })?.type === "fill") later();
            },
          )
          .subscribe()
      : null;
    return () => {
      void supabase.removeChannel(pubCh);
      if (own) void supabase.removeChannel(own);
    };
  }, [user, qc]);

  const lines: PerfLine[] = useMemo(
    () => [...(pub.data?.lines ?? []), ...(user ? (mine.data?.lines ?? []) : [])],
    [pub.data, mine.data, user],
  );

  const W = 720;
  const H = 260;
  const PAD = { top: 14, right: 110, bottom: 30, left: 8 };
  const now = pub.data?.computedAt ?? Date.now();
  const span = RANGE_MS[range];
  const t0 = pub.data?.startMs ?? now - (span ?? 7 * DAY);
  const t1 = Math.max(now, t0 + 60_000);
  const vals = lines.flatMap((l) => [l.carryInUsd, ...l.points.map((p) => p.cumUsd)]);
  const hasData = lines.some((l) => l.points.length > 0 || l.markers.length > 0 || l.carryInUsd !== 0);
  let min = Math.min(0, ...vals);
  let max = Math.max(0, ...vals);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const x = (t: number) => PAD.left + ((t - t0) / (t1 - t0)) * iw;
  const y = (v: number) => PAD.top + (1 - (v - min) / (max - min)) * ih;

  const valueAt = (l: PerfLine, t: number) => {
    let v = l.carryInUsd;
    for (const p of l.points) if (p.atMs <= t) v = p.cumUsd;
    return v;
  };

  // Nearest marker to the pointer, for the fill readout.
  const nearest = useMemo(() => {
    if (pinned) return pinned;
    if (hoverAt === null) return null;
    let best: { line: LineId; m: PerfMarker; d: number } | null = null;
    const tol = (t1 - t0) * 0.02;
    for (const l of lines)
      for (const m of l.markers) {
        const d = Math.abs(m.atMs - hoverAt);
        if (d <= tol && (!best || d < best.d)) best = { line: l.id, m, d };
      }
    return best ? { line: best.line, m: best.m } : null;
  }, [hoverAt, pinned, lines, t0, t1]);

  const ok = pub.isSuccess && !pub.isError;
  const updated = pub.dataUpdatedAt ? new Date(pub.dataUpdatedAt).toLocaleTimeString() : null;
  const mono = "ui-monospace, monospace";

  return (
    <section className="panel p-3 sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="min-w-0 text-base leading-tight sm:text-xl">Collection performance</h2>
        <div className="shrink-0">
          <label htmlFor="perf-range" className="sr-only">
            Time range
          </label>
          <select
            id="perf-range"
            value={range}
            onChange={(e) => setRange(e.target.value as RangeKey)}
            className="stencil border-2 border-line bg-paper px-2 py-1 text-xs sm:hidden"
          >
            {RANGES.map((r) => (
              <option key={r} value={r}>
                {r === "all" ? "All" : r}
              </option>
            ))}
          </select>
          <div role="group" aria-label="Time range" className="hidden border-2 border-line sm:flex">
            {RANGES.map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={range === r}
                onClick={() => setRange(r)}
                className={`stencil border-l-2 border-line px-1.5 py-0.5 text-[11px] first:border-l-0 ${
                  range === r ? "bg-lime text-ink" : "bg-paper"
                }`}
              >
                {r === "all" ? "All" : r}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs text-ink-muted">Cumulative realised P&L after fees, in USD. Real records only.</p>
        <span className="font-mono text-[11px] text-ink-muted">
          {pub.isError && updated ? (
            `Last updated ${updated}: retrying`
          ) : updated ? (
            <>
              {ok && <span className="mr-1 inline-block h-2 w-2 animate-pulse bg-tie align-middle" aria-hidden />}
              {ok ? "LIVE · " : ""}Updated {updated}
            </>
          ) : pub.isError ? (
            "Could not load: retrying"
          ) : (
            "Loading..."
          )}
        </span>
      </div>

      <div className="mt-3 bg-line p-1">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="block w-full touch-pan-y bg-[#0f141b]"
          role="img"
          aria-label="Collection performance chart"
          aria-describedby={tableId}
          onPointerMove={(e) => {
            const b = svgRef.current?.getBoundingClientRect();
            if (!b) return;
            const px = ((e.clientX - b.left) / b.width) * W;
            setHoverAt(t0 + ((px - PAD.left) / iw) * (t1 - t0));
          }}
          onPointerLeave={() => setHoverAt(null)}
        >
          <line x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} stroke="rgba(255,255,255,0.25)" />
          <text x={W - PAD.right + 8} y={y(0) + 6} fill="rgba(255,255,255,0.6)" fontSize={15} fontFamily={mono}>
            $0.00
          </text>
          {hasData && (
            <>
              <text x={W - PAD.right + 8} y={y(max) + 12} fill="rgba(255,255,255,0.6)" fontSize={15} fontFamily={mono}>
                {formatUsd(max)}
              </text>
              <text x={W - PAD.right + 8} y={y(min)} fill="rgba(255,255,255,0.6)" fontSize={15} fontFamily={mono}>
                {formatUsd(min)}
              </text>
            </>
          )}
          {lines
            .filter((l) => l.points.length > 0 || l.carryInUsd !== 0 || l.markers.length > 0)
            .map((l) => {
              const s = STYLE[l.id];
              const last = l.points.length ? l.points[l.points.length - 1]!.cumUsd : l.carryInUsd;
              const pts = [{ atMs: t0, cumUsd: l.carryInUsd }, ...l.points, { atMs: t1, cumUsd: last }];
              return (
                <g key={l.id}>
                  <path
                    d={step(pts.map((p) => ({ x: x(p.atMs), y: y(p.cumUsd) })))}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={s.width}
                    strokeDasharray={s.dash}
                    opacity={s.mode === "paper" ? 0.75 : 1}
                  />
                  {l.markers.map((m, i) => (
                    <circle
                      key={i}
                      cx={x(m.atMs)}
                      cy={y(m.cumUsd)}
                      r={5}
                      fill={s.mode === "live" ? s.color : "#0f141b"}
                      stroke={s.color}
                      strokeWidth={2}
                      className="cursor-pointer"
                      onClick={() => setPinned({ line: l.id, m })}
                    />
                  ))}
                </g>
              );
            })}
          <text x={PAD.left} y={H - 8} fill="rgba(255,255,255,0.55)" fontSize={15} fontFamily={mono}>
            {axisLabel(t0, t1 - t0)}
          </text>
          <text x={W - PAD.right} y={H - 8} textAnchor="end" fill="rgba(255,255,255,0.55)" fontSize={15} fontFamily={mono}>
            {axisLabel(t1, t1 - t0)}
          </text>
          {hoverAt !== null && hoverAt >= t0 && hoverAt <= t1 && (
            <line x1={x(hoverAt)} x2={x(hoverAt)} y1={PAD.top} y2={H - PAD.bottom} stroke="rgba(255,255,255,0.4)" pointerEvents="none" />
          )}
        </svg>
      </div>

      {nearest ? (
        <div className="mt-1 border-2 border-line bg-sunk p-2 font-mono text-[11px]">
          <div className="flex justify-between gap-2">
            <span>
              {new Date(nearest.m.atMs).toLocaleString()} · {nearest.m.venue} ·{" "}
              <strong>{nearest.m.mode === "live" ? "LIVE · real funds" : "PAPER"}</strong> · {nearest.m.side.toUpperCase()}
            </span>
            {pinned && (
              <button type="button" className="underline" onClick={() => setPinned(null)}>
                close
              </button>
            )}
          </div>
          <div>
            Size {nearest.m.size} at {formatUsd(nearest.m.price)} · notional {formatUsd(nearest.m.notionalUsd)} · fee{" "}
            {formatUsd(nearest.m.feeUsd)}
            {nearest.m.realisedUsd !== null && <> · realised {formatUsd(nearest.m.realisedUsd)}</>}
          </div>
          <div>
            {STYLE[nearest.line].label} {STYLE[nearest.line].mode === "live" ? "LIVE" : "PAPER"} cumulative:{" "}
            {formatUsd(nearest.m.cumUsd)}
          </div>
        </div>
      ) : (
        hoverAt !== null && (
          <p className="mt-1 font-mono text-[11px]">
            {new Date(hoverAt).toLocaleString()}:{" "}
            {lines
              .map((l) => `${STYLE[l.id].label} ${STYLE[l.id].mode === "live" ? "LIVE" : "PAPER"} ${formatUsd(valueAt(l, hoverAt))}`)
              .join(" · ")}
          </p>
        )
      )}

      <ul className="mt-3 grid gap-1 font-mono text-[11px] sm:grid-cols-2">
        {lines.map((l) => {
          const s = STYLE[l.id];
          const last = l.points.length ? l.points[l.points.length - 1]!.cumUsd : l.carryInUsd;
          const empty =
            l.id === "robinhood_live" && !pub.data?.robinhoodConfigured
              ? "not connected yet"
              : l.totalFills > 0
                ? "no fills in this range"
                : s.mode === "live"
                  ? "no live trades yet"
                  : "no paper trades yet";
          return (
            <li key={l.id} className="flex items-center gap-2">
              <svg width="28" height="10" aria-hidden>
                <line x1="0" x2="28" y1="5" y2="5" stroke={s.color} strokeWidth={s.width} strokeDasharray={s.dash} />
              </svg>
              <span>
                {s.label} <strong>{s.mode === "live" ? "LIVE · real funds" : "PAPER"}</strong>:{" "}
                {l.markers.length === 0 && l.carryInUsd === 0 ? (
                  <span className="text-ink-muted">{empty}</span>
                ) : (
                  formatUsd(last)
                )}
              </span>
            </li>
          );
        })}
      </ul>

      <table id={tableId} className="sr-only">
        <caption>Fills and cumulative realised P&L per line</caption>
        <tbody>
          {lines.flatMap((l) =>
            l.markers.map((m, i) => (
              <tr key={`${l.id}-${i}`}>
                <td>
                  {STYLE[l.id].label} {STYLE[l.id].mode}
                </td>
                <td>{new Date(m.atMs).toISOString()}</td>
                <td>
                  {m.side} {m.size} at {formatUsd(m.price)}, notional {formatUsd(m.notionalUsd)}, fee {formatUsd(m.feeUsd)}
                </td>
                <td>{formatUsd(m.cumUsd)}</td>
              </tr>
            )),
          )}
        </tbody>
      </table>
    </section>
  );
}
