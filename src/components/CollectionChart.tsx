import { PlanVsResultTable } from "@/components/PlanVsResultTable";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { layoutEndLabels } from "@/domain/chart-labels";
import {
  DEFAULT_RANGE,
  RANGES,
  RANGE_MS,
  markerSideLabel,
  type LineId,
  type PerfMarker,
  type RangeKey,
  type TotalLine,
  type TotalPoint,
} from "@/domain/performance";
import { formatUsd } from "@/domain/fills";
import type { PublicBucket, PublicLine } from "@/domain/collection-performance";
import { myPerformance, publicPerformance } from "@/lib/performance.functions";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { venueSelectedClass } from "@/lib/venue-style";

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
  collection_paper: { label: "Collection total", mode: "paper", color: "#8a909b", dash: "6 5", width: 2 },
  kraken_live: { label: "Kraken", mode: "live", color: "var(--venue-kraken)", width: 3.5 },
  robinhood_live: { label: "Robinhood", mode: "live", color: "var(--venue-robinhood)", width: 3.5 },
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
    const pubCh = supabase.channel("perf-public").on("broadcast", { event: "updated" }, later).subscribe();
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

  // Active LIVE venues for the range pill: live opted in and active live assignments.
  const liveVenues = useQuery({
    queryKey: ["live-venues", user?.id],
    enabled: !!user,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      if (!user?.id) return [] as string[];
      const [{ data: prof }, { data: rows }] = await Promise.all([
        supabase.from("profiles").select("live_enabled").eq("id", user.id).maybeSingle(),
        supabase.from("assignments").select("venue,mode").eq("user_id", user.id).eq("active", true).eq("mode", "live"),
      ]);
      if (!(prof as { live_enabled?: boolean } | null)?.live_enabled) return [] as string[];
      return [...new Set((rows ?? []).map((r) => r.venue))];
    },
  });
  useEffect(() => {
    if (!user?.id) return;
    const refresh = () => void qc.invalidateQueries({ queryKey: ["live-venues", user.id] });
    const channel = supabase.channel(`chart-live-venues-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "assignments", filter: `user_id=eq.${user.id}` }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles", filter: `id=eq.${user.id}` }, refresh)
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [user?.id, qc]);
  const lv = user ? (liveVenues.data ?? []) : [];
  const pill: "kraken" | "robinhood" | "both" | "none" =
    lv.includes("both") || (lv.includes("kraken") && lv.includes("robinhood")) ? "both" : lv.includes("kraken") ? "kraken" : lv.includes("robinhood") ? "robinhood" : "none";

  // Public lines arrive as masked buckets; draw them with the same renderer, no markers.
  const pubLines: PublicLine[] = useMemo(() => [...(pub.data?.lines ?? [])], [pub.data]);
  const pubBuckets = useMemo(() => {
    const m = new Map<LineId, PublicBucket[]>();
    for (const l of pubLines) if (l.published) m.set(l.id, [...l.buckets]);
    return m;
  }, [pubLines]);
  const mineLines: TotalLine[] = useMemo(() => (user ? [...(mine.data?.lines ?? [])] : []), [mine.data, user]);
  const lines: TotalLine[] = useMemo(() => {
    const start = pub.data?.startMs ?? 0;
    const conv = pubLines.flatMap((l): TotalLine[] => {
      if (!l.published) return [];
      const tp = (atMs: number, total: number, realised: number, unrealised: number): TotalPoint => ({
        atMs, cumUsd: total, realisedUsd: realised, unrealisedUsd: unrealised, open: 0, unpriced: 0, stale: false, markSource: null, markAtMs: null,
      });
      const totals = [tp(start, l.carryInUsd, l.carryInUsd, 0), ...l.buckets.map((b) => tp(b.atMs, b.totalUsd, b.realisedUsd, b.unrealisedUsd))];
      return [{
        id: l.id, carryInUsd: l.carryInUsd, points: l.buckets.map((b) => ({ atMs: b.atMs, cumUsd: b.totalUsd })), markers: [],
        fills: l.buckets.reduce((s, b) => s + b.fills, 0), totalFills: 1, totals, current: totals[totals.length - 1]!,
      }];
    });
    return [...conv, ...mineLines];
  }, [pubLines, mineLines, pub.data]);

  const W = 720;
  const H = 260;
  const PAD = { top: 14, right: 110, bottom: 30, left: 8 };
  const now = pub.data?.computedAt ?? Date.now();
  const span = RANGE_MS[range];
  const t0 = pub.data?.startMs ?? now - (span ?? 7 * DAY);
  const t1 = Math.max(now, t0 + 60_000);
  const vals = lines.flatMap((l) => (l.totals ?? []).flatMap((p) => [p.cumUsd, p.realisedUsd]));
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

  const pointAt = (l: TotalLine, t: number): TotalPoint | null => {
    let v: TotalPoint | null = l.totals?.[0] ?? null;
    for (const p of l.totals ?? []) if (p.atMs <= t) v = p;
    return v;
  };
  const markLabel = (p: TotalPoint | null) =>
    p && p.open > 0
      ? p.markSource && p.markAtMs !== null
        ? `marked at ${p.markSource} ${new Date(p.markAtMs).toLocaleTimeString()}${p.stale ? " (last known price, carried)" : ""}${p.unpriced ? `, ${p.unpriced} unpriced and excluded` : ""}`
        : `${p.unpriced} open position(s) have no price: excluded`
      : "no open positions";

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
          <RangePill range={range} onChange={setRange} venue={pill} />
        </div>
      </div>
      <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs text-ink-muted">Collective realised + open P&L of TEMP Agency holders, in USD. Aggregated across the collection; no individual TEMP or holder is shown. Lighter band = open positions, estimated. Real records only.</p>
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
          <line x1={PAD.left} x2={W - PAD.right} y1={Math.round(y(0)) + 0.5} y2={Math.round(y(0)) + 0.5} stroke="rgba(255,255,255,0.25)" />
          {layoutEndLabels(
            [
              { id: "zero", text: formatUsd(0), y: y(0) + 6, priority: 1 },
              ...(hasData
                ? [
                    { id: "max", text: formatUsd(max), y: y(max) + 12 },
                    { id: "min", text: formatUsd(min), y: y(min) },
                  ]
                : []),
            ],
            { minGap: 18, top: PAD.top + 12, bottom: H - PAD.bottom },
          ).map((l) => (
            <text key={l.id} x={W - PAD.right + 8} y={l.y} fill="rgba(255,255,255,0.6)" fontSize={15} fontFamily={mono}>
              {l.text}
            </text>
          ))}
          {lines
            .filter((l) => l.points.length > 0 || l.carryInUsd !== 0 || l.markers.length > 0)
            .map((l) => {
              const s = STYLE[l.id];
              const last = l.points.length ? l.points[l.points.length - 1]!.cumUsd : l.carryInUsd;
              const pts = [{ atMs: t0, cumUsd: l.carryInUsd }, ...l.points, { atMs: t1, cumUsd: last }];
              const tot = l.totals ?? [];
              const band =
                tot.length > 1 && tot.some((p) => Math.abs(p.unrealisedUsd) > 0.005)
                  ? (() => {
                      const top = tot.map((p, i) => {
                        const nx = x(tot[i + 1]?.atMs ?? p.atMs);
                        return `L${x(p.atMs).toFixed(1)},${y(p.cumUsd).toFixed(1)}L${nx.toFixed(1)},${y(p.cumUsd).toFixed(1)}`;
                      });
                      const bottom = [...tot].reverse().map((p, j, arr) => {
                        const nx = x(arr[j - 1]?.atMs ?? p.atMs);
                        return `L${nx.toFixed(1)},${y(p.realisedUsd).toFixed(1)}L${x(p.atMs).toFixed(1)},${y(p.realisedUsd).toFixed(1)}`;
                      });
                      return `M${x(tot[0]!.atMs).toFixed(1)},${y(tot[0]!.realisedUsd).toFixed(1)}${top.join("")}${bottom.join("")}Z`;
                    })()
                  : null;
              return (
                <g key={l.id}>
                  {band && <path d={band} fill={s.color} opacity={0.14} stroke="none" pointerEvents="none" />}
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
              <strong>{nearest.m.mode === "live" ? "LIVE · real funds" : "PAPER"}</strong> · {markerSideLabel(nearest.m)}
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
            {formatUsd(nearest.m.cumUsd)} total
          </div>
        </div>
      ) : (
        hoverAt !== null && (
          <p className="mt-1 font-mono text-[11px]">
            {new Date(hoverAt).toLocaleString()}:{" "}
            {lines.map((l) => {
              const p = pointAt(l, hoverAt);
              const bs = pubBuckets.get(l.id);
              if (bs) {
                const b: PublicBucket | null = bs.find((x) => x.atMs >= hoverAt) ?? null;
                return (
                  <span key={l.id} className="block">
                    Collection {STYLE[l.id].label} {STYLE[l.id].mode === "live" ? "LIVE" : "PAPER"}:{" "}
                    {b ? (
                      <>
                        bucket to {new Date(b.atMs).toLocaleString()} · Total {formatUsd(b.totalUsd)} · Realised {formatUsd(b.realisedUsd)} · Unrealised{" "}
                        {formatUsd(b.unrealisedUsd)} (estimated) · {b.temps} TEMPs · {b.fills} fill{b.fills === 1 ? "" : "s"} in bucket
                      </>
                    ) : (
                      <>start of range · Total {formatUsd(l.carryInUsd)}</>
                    )}
                  </span>
                );
              }
              return (
                <span key={l.id} className="block">
                  {STYLE[l.id].label} {STYLE[l.id].mode === "live" ? "LIVE" : "PAPER"}: Total {formatUsd(p?.cumUsd ?? 0)} · Realised{" "}
                  {formatUsd(p?.realisedUsd ?? 0)} · Unrealised {formatUsd(p?.unrealisedUsd ?? 0)} (estimated) · {p?.open ?? 0} open ·{" "}
                  {markLabel(p)}
                </span>
              );
            })}
          </p>
        )
      )}

      <ul className="mt-3 grid gap-1 font-mono text-[11px] sm:grid-cols-2" aria-label="Collection lines">
        {pubLines.map((pl) => {
          const s = STYLE[pl.id];
          const l = lines.find((x) => x.id === pl.id);
          return (
            <li key={pl.id} className="flex items-start gap-2">
              <svg width="28" height="10" aria-hidden>
                <line x1="0" x2="28" y1="5" y2="5" stroke={s.color} strokeWidth={s.width} strokeDasharray={s.dash} />
              </svg>
              <span>
                {s.label} <strong>{s.mode === "live" ? "LIVE · real funds" : "PAPER"}</strong>:{" "}
                {pl.published && !pl.movement ? (
                  <span className="text-ink-muted">total {formatUsd(pl.carryInUsd)} · Not enough holders active in this range to show movement</span>
                ) : pl.published && l ? (
                  <>
                    total {formatUsd(l.current.cumUsd)} (realised {formatUsd(l.current.realisedUsd)}, open {formatUsd(l.current.unrealisedUsd)}, estimated)
                  </>
                ) : !pl.published && pl.reason === "not_enough_holders" ? (
                  <span className="text-ink-muted">Not enough holders trading yet to publish without identifying anyone</span>
                ) : (
                  <span className="text-ink-muted">
                    {pl.id === "robinhood_live" && !pub.data?.robinhoodConfigured ? "not connected yet" : s.mode === "live" ? "no live trades yet" : "no paper trades yet"}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {mineLines.length > 0 && (
        <div className="mt-2 border-t-2 border-line-soft pt-2">
          <div className="stencil text-[10px] text-ink-muted">My agents · only you see these</div>
      <ul className="mt-1 grid gap-1 font-mono text-[11px] sm:grid-cols-2">
        {mineLines.map((l) => {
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
            <li key={l.id} className="flex items-start gap-2">
              <svg width="28" height="10" aria-hidden>
                <line x1="0" x2="28" y1="5" y2="5" stroke={s.color} strokeWidth={s.width} strokeDasharray={s.dash} />
              </svg>
              <span>
                {s.label} <strong>{s.mode === "live" ? "LIVE · real funds" : "PAPER"}</strong>:{" "}
                {l.totalFills === 0 ? (
                  <span className="text-ink-muted">{empty}</span>
                ) : l.current ? (
                  <>
                    total {formatUsd(l.current.cumUsd)} (realised {formatUsd(l.current.realisedUsd)}, open{" "}
                    {formatUsd(l.current.unrealisedUsd)}
                    {l.current.open > 0 ? ", estimated" : ""})
                    {l.current.open > 0 && <span className="block text-ink-faint">{markLabel(l.current)}</span>}
                  </>
                ) : (
                  formatUsd(last)
                )}
              </span>
            </li>
          );
        })}
      </ul>
        </div>
      )}
      <PlanVsResultTable />

      <div className="sr-only overflow-hidden">
      <table id={tableId}>
        <caption>Your own fills and cumulative P&L (collection lines are aggregated and have no per-fill rows)</caption>
        <tbody>
          {lines.flatMap((l) =>
            l.markers.map((m, i) => (
              <tr key={`${l.id}-${i}`}>
                <td>
                  {STYLE[l.id].label} {STYLE[l.id].mode}
                </td>
                <td>{new Date(m.atMs).toISOString()}</td>
                <td>
                  {markerSideLabel(m).toLowerCase()} {m.size} at {formatUsd(m.price)}, notional {formatUsd(m.notionalUsd)}, fee {formatUsd(m.feeUsd)}
                </td>
                <td>{formatUsd(m.cumUsd)}</td>
              </tr>
            )),
          )}
        </tbody>
      </table>
      </div>
    </section>
  );
}

const RANGE_WORDS: Record<RangeKey, string> = {
  "15m": "15 minutes",
  "30m": "30 minutes",
  "1h": "1 hour",
  "4h": "4 hours",
  "8h": "8 hours",
  "24h": "24 hours",
  "3d": "3 days",
  "7d": "7 days",
  "30d": "30 days",
  "1y": "1 year",
  all: "all time",
};

/**
 * Range control: a small pill coloured by the holder's active LIVE venue.
 * The visible pill is ~22px; the surrounding label keeps a 32px tap target.
 */
export function RangePill({
  range,
  onChange,
  venue,
}: {
  range: RangeKey;
  onChange: (r: RangeKey) => void;
  venue: "kraken" | "robinhood" | "both" | "none";
}) {
  const live =
    venue === "both" ? " (live on Kraken and Robinhood)" : venue === "kraken" ? " (live on Kraken)" : venue === "robinhood" ? " (live on Robinhood)" : "";
  const look =
    venue === "kraken"
      ? venueSelectedClass("kraken")
      : venue === "robinhood"
        ? venueSelectedClass("robinhood")
        : venue === "both"
          ? "range-pill-both"
          : "bg-paper text-ink";
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // Close on any click or tap outside the pill and its menu.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  const choose = (r: RangeKey) => {
    setOpen(false);
    if (r !== range) onChange(r);
    triggerRef.current?.focus();
  };

  const openMenu = () => {
    setHighlight(RANGES.indexOf(range));
    setOpen(true);
  };

  const onTriggerKeyDown = (e: React.KeyboardEvent) => {
    if (open) {
      onMenuKeyDown(e);
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openMenu();
    }
  };

  const onMenuKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, RANGES.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const next = RANGES[highlight];
      if (next) choose(next);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className="relative inline-flex min-h-8 items-center bg-transparent" data-venue={venue}>
      <button
        ref={triggerRef}
        id="perf-range"
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Time range, ${RANGE_WORDS[range]}${live}`}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={onTriggerKeyDown}
        className={`range-pill-control stencil h-[22px] rounded-full border-2 border-line py-0 pl-2.5 pr-5 text-[10px] leading-none transition-none [background-clip:padding-box] ${look}`}
      >
        {range === "all" ? "All" : range.toUpperCase()}
      </button>
      <svg
        aria-hidden
        viewBox="0 0 8 10"
        className={`pointer-events-none absolute right-2 h-[7px] w-[6px] transition-transform duration-150 ${open ? "rotate-180" : ""}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      >
        <path d="M1 4l3-3 3 3M1 6l3 3 3-3" />
      </svg>
      {open && (
        <ul
          ref={listRef}
          role="listbox"
          aria-label="Time range"
          tabIndex={-1}
          onKeyDown={onMenuKeyDown}
          className="range-pill-menu absolute right-0 top-[calc(100%+4px)] z-50 m-0 min-w-[7rem] list-none border-2 border-line bg-paper p-1 hard-sm"
        >
          {RANGES.map((r, i) => (
            <li key={r} role="none">
              <button
                type="button"
                role="option"
                aria-selected={r === range}
                tabIndex={-1}
                onClick={() => choose(r)}
                onMouseEnter={() => setHighlight(i)}
                className={`stencil flex w-full items-center justify-between gap-2 border-2 px-2 py-1 text-[10px] leading-none ${
                  i === highlight ? "border-line bg-sunk" : "border-transparent"
                } ${r === range ? "text-ink" : "text-ink-muted"}`}
              >
                <span>{RANGE_WORDS[r]}</span>
                {r === range && (
                  <svg aria-hidden viewBox="0 0 10 10" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M1.5 5.5l2.5 2.5 4.5-5.5" />
                  </svg>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
