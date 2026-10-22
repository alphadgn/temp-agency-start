import { useId, useRef, useState } from "react";

import type { PnlPoint } from "@/domain/pnl";
import { signedMoney } from "@/domain/agent-card";
import { layoutEndLabels } from "@/domain/chart-labels";

/**
 * Realised P&L over time, inline SVG on the dark desk surface. The line steps:
 * it moves only where a trade closed, and holds flat between closes. Green
 * while the running total is at or above zero, red below. Hover or touch
 * shows the total at that close.
 */

const GOOD = "#3ddc84";
const BAD = "#ff5a5a";

function day(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function stepPath(pts: readonly { x: number; y: number }[]): string {
  return pts
    .map((p, i) => {
      if (i === 0) return `M${p.x.toFixed(1)},${p.y.toFixed(1)}`;
      return `H${p.x.toFixed(1)}V${p.y.toFixed(1)}`;
    })
    .join("");
}

export function PnlChart({
  points,
  nowMs,
  height = 220,
}: {
  points: readonly PnlPoint[];
  nowMs: number;
  height?: number;
}) {
  const tableId = useId();
  const clipId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  const W = 720;
  const H = height;
  const PAD = { top: 14, right: 96, bottom: 34, left: 8 };

  // Nothing closed yet: a flat $0 line over the last week, so the chart is
  // there from the start and fills in as trades close.
  const empty = points.length === 0;
  const end = nowMs > 0 ? nowMs : Date.UTC(2026, 0, 1);
  const series: PnlPoint[] = empty ? [{ atMs: end - 7 * 86_400_000, cumUsd: 0 }] : [...points];
  // Carry the last total to now, so the line ends today.
  const lastPoint = series[series.length - 1]!;
  if (end > lastPoint.atMs) series.push({ atMs: end, cumUsd: lastPoint.cumUsd });
  if (series.length === 1) series.unshift({ atMs: lastPoint.atMs - 3_600_000, cumUsd: 0 });

  const values = series.map((p) => p.cumUsd);
  let min = Math.min(0, ...values);
  let max = Math.max(0, ...values);
  // All at zero: keep the $0 line in the middle, not on the floor.
  if (min === 0 && max === 0) {
    min = -1;
    max = 1;
  }
  const span = max - min || 1;
  const t0 = series[0]!.atMs;
  const t1 = series[series.length - 1]!.atMs;
  const tSpan = t1 - t0 || 1;
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;

  const x = (at: number) => PAD.left + ((at - t0) / tSpan) * innerW;
  const y = (v: number) => PAD.top + (1 - (v - min) / span) * innerH;
  const zeroY = y(0);
  const pts = series.map((p) => ({ x: x(p.atMs), y: y(p.cumUsd) }));
  const line = stepPath(pts);
  const area = `${line}V${zeroY.toFixed(1)}H${pts[0]!.x.toFixed(1)}Z`;
  const last = series[series.length - 1]!.cumUsd;

  // Hover snaps to the real closes only, never to the carried-to-now end.
  const marks = points;
  const onMove = (clientX: number) => {
    const svg = svgRef.current;
    if (!svg || marks.length === 0) return;
    const box = svg.getBoundingClientRect();
    const at = t0 + ((((clientX - box.left) / box.width) * W - PAD.left) / innerW) * tSpan;
    let best = 0;
    for (let i = 1; i < marks.length; i++) {
      if (Math.abs(marks[i]!.atMs - at) < Math.abs(marks[best]!.atMs - at)) best = i;
    }
    setHover(best);
  };
  const h = hover === null ? null : marks[hover]!;

  const ticks = (empty ? [0] : [max, 0, min]).filter((v, i, a) => a.indexOf(v) === i);

  return (
    <div className="relative">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="block w-full touch-pan-y"
        role="img"
        aria-label={`Realised P&L, now ${signedMoney(last)}`}
        aria-describedby={tableId}
        onPointerMove={(e) => onMove(e.clientX)}
        onPointerDown={(e) => onMove(e.clientX)}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <clipPath id={`${clipId}-up`}>
            <rect x={0} y={0} width={W} height={zeroY + 1} />
          </clipPath>
          <clipPath id={`${clipId}-down`}>
            <rect x={0} y={zeroY + 1} width={W} height={H - zeroY} />
          </clipPath>
        </defs>

        {ticks.map((v) => (
          <line
            key={v}
            x1={PAD.left}
            x2={W - PAD.right}
            y1={y(v)}
            y2={y(v)}
            stroke="rgba(255,255,255,0.12)"
            strokeDasharray={v === 0 ? undefined : "2 4"}
          />
        ))}
        {layoutEndLabels(
          ticks.map((v) => ({ id: String(v), text: v === 0 ? "$0" : signedMoney(v), y: y(v) + 6, priority: v === 0 ? 1 : 0 })),
          { minGap: 22, top: PAD.top + 6, bottom: H - PAD.bottom + 6 },
        ).map((l) => (
          <text key={l.id} x={W - PAD.right + 8} y={l.y} fill="rgba(255,255,255,0.55)" fontSize={18} fontFamily="ui-monospace, monospace">
            {l.text}
          </text>
        ))}

        <path d={area} fill={GOOD} fillOpacity={0.12} clipPath={`url(#${clipId}-up)`} />
        <path d={area} fill={BAD} fillOpacity={0.12} clipPath={`url(#${clipId}-down)`} />
        <path d={line} fill="none" stroke={GOOD} strokeWidth={2} clipPath={`url(#${clipId}-up)`} />
        <path d={line} fill="none" stroke={BAD} strokeWidth={2} clipPath={`url(#${clipId}-down)`} />

        <text
          x={PAD.left}
          y={H - 8}
          fill="rgba(255,255,255,0.55)"
          fontSize={18}
          fontFamily="ui-monospace, monospace"
        >
          {day(t0)}
        </text>
        <text
          x={W - PAD.right}
          y={H - 8}
          textAnchor="end"
          fill="rgba(255,255,255,0.55)"
          fontSize={18}
          fontFamily="ui-monospace, monospace"
        >
          {day(t1)}
        </text>

        {h && (
          <g pointerEvents="none">
            <line
              x1={x(h.atMs)}
              x2={x(h.atMs)}
              y1={PAD.top}
              y2={H - PAD.bottom}
              stroke="rgba(255,255,255,0.4)"
            />
            <circle
              cx={x(h.atMs)}
              cy={y(h.cumUsd)}
              r={5}
              fill={h.cumUsd < 0 ? BAD : GOOD}
              stroke="#0f141b"
              strokeWidth={2}
            />
          </g>
        )}
      </svg>

      {h && (
        <div
          className="pointer-events-none absolute top-1 border border-white/20 bg-[#0b0f14] px-2 py-1 font-mono text-[11px] text-white"
          style={{
            left: `${Math.min(70, Math.max(0, (x(h.atMs) / W) * 100 - 10))}%`,
          }}
        >
          <div className="text-white/60">
            {new Date(h.atMs).toLocaleString(undefined, {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          </div>
          <div className={h.cumUsd < 0 ? "text-[#ff5a5a]" : "text-[#3ddc84]"}>
            {signedMoney(h.cumUsd)}
          </div>
        </div>
      )}

      {empty && (
        <p className="pointer-events-none absolute inset-x-0 top-2 text-center font-mono text-[11px] text-white/50">
          $0.00 so far: the line moves as trades close.
        </p>
      )}

      <table id={tableId} className="sr-only">
        <caption>Realised P&L after each close</caption>
        <tbody>
          {points.map((p) => (
            <tr key={p.atMs}>
              <td>{new Date(p.atMs).toISOString()}</td>
              <td>{signedMoney(p.cumUsd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A small step line for a card. Same colours; no axis. */
export function PnlSparkline({ points }: { points: readonly PnlPoint[] }) {
  const clipId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const W = 120;
  const H = 32;
  if (points.length === 0) {
    // At zero: a flat line through the middle.
    return (
      <svg viewBox="0 0 120 32" className="block h-8 w-full" preserveAspectRatio="none" aria-hidden>
        <line
          x1={0}
          x2={120}
          y1={16}
          y2={16}
          stroke="#3ddc84"
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    );
  }
  const series =
    points.length === 1 ? [{ atMs: points[0]!.atMs - 1, cumUsd: 0 }, ...points] : points;
  const values = series.map((p) => p.cumUsd);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const span = max - min || 1;
  const t0 = series[0]!.atMs;
  const tSpan = series[series.length - 1]!.atMs - t0 || 1;
  const x = (at: number) => ((at - t0) / tSpan) * W;
  const y = (v: number) => 2 + (1 - (v - min) / span) * (H - 4);
  const zeroY = y(0);
  const line = stepPath(series.map((p) => ({ x: x(p.atMs), y: y(p.cumUsd) })));
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="block h-8 w-full"
      preserveAspectRatio="none"
      aria-hidden
    >
      <defs>
        <clipPath id={`${clipId}-up`}>
          <rect x={0} y={0} width={W} height={zeroY + 1} />
        </clipPath>
        <clipPath id={`${clipId}-down`}>
          <rect x={0} y={zeroY + 1} width={W} height={H - zeroY} />
        </clipPath>
      </defs>
      <line x1={0} x2={W} y1={zeroY} y2={zeroY} stroke="rgba(255,255,255,0.15)" />
      <path
        d={line}
        fill="none"
        stroke={GOOD}
        strokeWidth={1.5}
        clipPath={`url(#${clipId}-up)`}
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={line}
        fill="none"
        stroke={BAD}
        strokeWidth={1.5}
        clipPath={`url(#${clipId}-down)`}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
