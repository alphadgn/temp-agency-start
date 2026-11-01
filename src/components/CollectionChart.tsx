import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { layoutEndLabels } from "@/domain/chart-labels";
import { RANGES, type RangeKey } from "@/domain/performance";
import { formatUsd } from "@/domain/fills";
import type { CollectionTotal, PublicLine } from "@/domain/collection-performance";
import { VENUE_LINE_COLOUR } from "@/domain/chart-colours";
import { publicPerformance } from "@/lib/performance.functions";
import { venueSelectedClass } from "@/lib/venue-style";

/**
 * The signed-out home chart: the collection's lifetime P&L (realised plus
 * open, from the first trade), LIVE and PAPER as separate lines that are
 * never summed. Aggregates only, computed on the server once a minute; no
 * holder, wallet or TEMP is ever shown, and venue splits appear only for a
 * venue with 3 or more holders. Signed-in holders see My Agent's Performance.
 */

interface Style {
  readonly label: string;
  readonly mode: "paper" | "live";
  readonly color: string;
  readonly dash?: string;
  readonly width: number;
}

type PublicId = "collection_live" | "collection_paper" | "kraken_live" | "robinhood_live";

/** Totals span venues, so they take the neutral total colour; venue splits take their venue colour. */
const STYLE: Record<PublicId, Style> = {
  collection_live: { label: "Collection total", mode: "live", color: "var(--chart-total)", width: 3.5 },
  collection_paper: { label: "Collection total", mode: "paper", color: "var(--chart-total)", dash: "6 5", width: 2 },
  kraken_live: { label: "Kraken", mode: "live", color: VENUE_LINE_COLOUR.kraken, dash: "10 3", width: 2.5 },
  robinhood_live: { label: "Robinhood", mode: "live", color: VENUE_LINE_COLOUR.robinhood, dash: "10 3", width: 2.5 },
};

const RANGE_KEY = "temp-public-range";
/** The public chart opens on All: the collection's whole history. */
const PUBLIC_DEFAULT_RANGE: RangeKey = "all";
const DAY = 86_400_000;

function readRange(): RangeKey {
  try {
    const v = window.localStorage.getItem(RANGE_KEY);
    if (v && (RANGES as readonly string[]).includes(v)) return v as RangeKey;
  } catch {
    // storage unavailable
  }
  return PUBLIC_DEFAULT_RANGE;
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

interface DrawLine {
  readonly id: PublicId;
  readonly carryInUsd: number;
  readonly points: readonly { atMs: number; totalUsd: number; realisedUsd: number; unrealisedUsd: number }[];
}

const holdersNote = (h: number | "<3") => (h === "<3" ? "fewer than 3 holders trading" : `${h} holders trading`);

export function CollectionChart() {
  const getPublic = useServerFn(publicPerformance);
  const tableId = useId();
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverAt, setHoverAt] = useState<number | null>(null);
  const [range, setRangeState] = useState<RangeKey>(PUBLIC_DEFAULT_RANGE);

  useEffect(() => setRangeState(readRange()), []);
  const setRange = (r: RangeKey) => {
    setRangeState(r);
    try {
      window.localStorage.setItem(RANGE_KEY, r);
    } catch {
      // storage unavailable
    }
  };

  const pub = useQuery({
    queryKey: ["perf-public", range],
    queryFn: () => getPublic({ data: { range } }),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    placeholderData: (prev) => prev,
  });

  const totals: CollectionTotal[] = useMemo(() => [...(pub.data?.totals ?? [])], [pub.data]);
  const venueLines: PublicLine[] = useMemo(() => [...(pub.data?.lines ?? [])], [pub.data]);
  const lines: DrawLine[] = useMemo(() => {
    const out: DrawLine[] = [];
    for (const t of totals) if (t.published) out.push({ id: t.id, carryInUsd: t.carryInUsd, points: t.buckets });
    for (const l of venueLines)
      if (l.published && (l.id === "kraken_live" || l.id === "robinhood_live")) out.push({ id: l.id, carryInUsd: l.carryInUsd, points: l.buckets });
    return out;
  }, [totals, venueLines]);

  const W = 720;
  const H = 260;
  const PAD = { top: 14, right: 110, bottom: 30, left: 8 };
  const now = pub.data?.computedAt ?? Date.now();
  const t0 = pub.data?.startMs ?? now - 7 * DAY;
  const t1 = Math.max(now, t0 + 60_000);
  const vals = lines.flatMap((l) => [l.carryInUsd, ...l.points.flatMap((p) => [p.totalUsd, p.realisedUsd])]);
  const hasData = lines.some((l) => l.points.length > 0 || l.carryInUsd !== 0);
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

  const ok = pub.isSuccess && !pub.isError;
  const updated = pub.dataUpdatedAt ? new Date(pub.dataUpdatedAt).toLocaleTimeString() : null;
  const mono = "ui-monospace, monospace";
  const anySmall = totals.some((t) => t.published && t.holders === "<3");

  return (
    <section className="panel p-3 sm:p-4" aria-label="Collection performance">
      <div className="flex items-center justify-between gap-2">
        <h2 className="min-w-0 text-base leading-tight sm:text-xl">Collection performance</h2>
        <div className="shrink-0">
          <RangePill range={range} onChange={setRange} venue="none" />
        </div>
      </div>
      <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs text-ink-muted">
          Lifetime P&L of TEMP Agency holders (realised plus open), in USD, from the first trade. LIVE and PAPER are separate lines and never added together. Aggregated across the collection: no holder, wallet or TEMP is shown. Lighter band = open positions, estimated. Updated each minute.
        </p>
        <span className="font-mono text-[11px] text-ink-muted">
          {pub.isError && updated ? (
            `Last updated ${updated}: retrying`
          ) : updated ? (
            <>
              {ok && <span className="mr-1 inline-block h-2 w-2 animate-pulse bg-tie align-middle" aria-hidden />}
              Updated {updated}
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
          {lines.map((l) => {
            const s = STYLE[l.id];
            const last = l.points.length ? l.points[l.points.length - 1]!.totalUsd : l.carryInUsd;
            const pts = [{ atMs: t0, totalUsd: l.carryInUsd }, ...l.points, { atMs: t1, totalUsd: last }];
            const tot = l.points;
            const band =
              tot.length > 1 && tot.some((p) => Math.abs(p.unrealisedUsd) > 0.005)
                ? (() => {
                    const top = tot.map((p, i) => {
                      const nx = x(tot[i + 1]?.atMs ?? p.atMs);
                      return `L${x(p.atMs).toFixed(1)},${y(p.totalUsd).toFixed(1)}L${nx.toFixed(1)},${y(p.totalUsd).toFixed(1)}`;
                    });
                    const bottom = [...tot].reverse().map((p, j, arr) => {
                      const nx = x(arr[j - 1]?.atMs ?? p.atMs);
                      return `L${nx.toFixed(1)},${y(p.realisedUsd).toFixed(1)}L${x(p.atMs).toFixed(1)},${y(p.realisedUsd).toFixed(1)}`;
                    });
                    return `M${x(tot[0]!.atMs).toFixed(1)},${y(tot[0]!.realisedUsd).toFixed(1)}${top.join("")}${bottom.join("")}Z`;
                  })()
                : null;
            return (
              <g key={l.id} data-line={l.id}>
                {band && <path d={band} fill={s.color} opacity={0.14} stroke="none" pointerEvents="none" />}
                <path
                  d={step(pts.map((p) => ({ x: x(p.atMs), y: y(p.totalUsd) })))}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={s.width}
                  strokeDasharray={s.dash}
                  opacity={s.mode === "paper" ? 0.8 : 1}
                />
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

      {hoverAt !== null && hoverAt >= t0 && hoverAt <= t1 && lines.length > 0 && (
        <p className="mt-1 font-mono text-[11px]">
          {new Date(hoverAt).toLocaleString()}:{" "}
          {lines.map((l) => {
            const s = STYLE[l.id];
            const b = l.points.find((p) => p.atMs >= hoverAt) ?? null;
            return (
              <span key={l.id} className="block">
                {s.label} {s.mode === "live" ? "LIVE" : "PAPER"}:{" "}
                {b ? (
                  <>
                    to {new Date(b.atMs).toLocaleString()} · Total {formatUsd(b.totalUsd)} · Realised {formatUsd(b.realisedUsd)} · Open {formatUsd(b.unrealisedUsd)} (estimated)
                  </>
                ) : (
                  <>start of range · Total {formatUsd(l.carryInUsd)}</>
                )}
              </span>
            );
          })}
        </p>
      )}

      <ul className="mt-3 grid gap-1 font-mono text-[11px] sm:grid-cols-2" aria-label="Collection lines">
        {totals.map((t) => {
          const s = STYLE[t.id];
          const l = lines.find((x) => x.id === t.id);
          const cur = l?.points.at(-1);
          return (
            <li key={t.id} className="flex items-start gap-2" data-line={t.id}>
              <svg width="28" height="10" aria-hidden className="mt-0.5 shrink-0 bg-[#0f141b]">
                <line x1="0" x2="28" y1="5" y2="5" stroke={s.color} strokeWidth={s.width} strokeDasharray={s.dash} />
              </svg>
              <span>
                {s.label} <strong>{s.mode === "live" ? "LIVE · real funds" : "PAPER"}</strong>:{" "}
                {t.published && !t.movement ? (
                  <span className="text-ink-muted">total {formatUsd(t.carryInUsd)} · not enough holders active in this range to show movement</span>
                ) : t.published ? (
                  <>
                    total {formatUsd(cur?.totalUsd ?? t.carryInUsd)}
                    {cur ? <> (realised {formatUsd(cur.realisedUsd)}, open {formatUsd(cur.unrealisedUsd)}, estimated)</> : null}
                    <span className="block text-ink-muted">Collection total, {holdersNote(t.holders)}</span>
                  </>
                ) : t.reason === "no_trades" ? (
                  <span className="text-ink-muted">{s.mode === "live" ? "no live trades yet" : "no paper trades yet"}</span>
                ) : (
                  <span className="text-ink-muted">Not shown yet: fewer than 3 holders trade {s.mode === "live" ? "live" : "on paper"}, and the line would show one or two people's results.</span>
                )}
              </span>
            </li>
          );
        })}
        {venueLines.map((pl) => {
          if (pl.id !== "kraken_live" && pl.id !== "robinhood_live") return null;
          const s = STYLE[pl.id];
          const l = lines.find((x) => x.id === pl.id);
          return (
            <li key={pl.id} className="flex items-start gap-2" data-line={pl.id}>
              <svg width="28" height="10" aria-hidden className="mt-0.5 shrink-0 bg-[#0f141b]">
                <line x1="0" x2="28" y1="5" y2="5" stroke={s.color} strokeWidth={s.width} strokeDasharray={s.dash} />
              </svg>
              <span>
                {s.label} <strong>LIVE · real funds</strong>:{" "}
                {pl.published && l ? (
                  <>total {formatUsd(l.points.at(-1)?.totalUsd ?? l.carryInUsd)}</>
                ) : (
                  <span className="text-ink-muted">not enough holders active in this range to show movement</span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {anySmall && (
        <p className="mt-2 font-mono text-[10px] text-ink-faint">
          With fewer than 3 holders trading, the line is shown only for holders who agreed to be shown, at hourly or coarser points, with no venue split and no trade counts.
        </p>
      )}

      <div className="sr-only overflow-hidden">
        <table id={tableId}>
          <caption>Collection lifetime P&L by line (aggregated; no per-trade rows)</caption>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id}>
                <td>
                  {STYLE[l.id].label} {STYLE[l.id].mode}
                </td>
                <td>{formatUsd(l.points.at(-1)?.totalUsd ?? l.carryInUsd)}</td>
              </tr>
            ))}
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
