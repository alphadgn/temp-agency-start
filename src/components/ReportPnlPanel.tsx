import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { myPerformance } from "@/lib/performance.functions";
import { REPORT_RANGES, REPORT_RANGE_LABELS, reportPerformance, type ReportRange } from "@/domain/report-performance";
import { VENUE_LINE_COLOUR } from "@/domain/chart-colours";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";

const money = (value: number | null) => value === null ? "unknown" : value.toLocaleString("en-US", { style: "currency", currency: "USD" });
const stamp = (ms: number) => new Date(ms).toLocaleString("en-US", { timeZone: "UTC", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) + " UTC";

export function ReportPnlPanel() {
  const { user } = useAuth();
  const read = useServerFn(myPerformance);
  const [range, setRange] = useState<ReportRange>("24h");
  const [mode, setMode] = useState<"paper" | "live">("paper");
  const [hover, setHover] = useState<number | null>(null);
  const titleId = useId();
  const q = useQuery({
    queryKey: ["report-personal-performance", user?.id, range],
    queryFn: () => read({ data: { range } }),
    enabled: Boolean(user),
    refetchInterval: 60_000,
  });
  const result = q.data ? reportPerformance(q.data.lines, mode, range) : null;
  const points = result?.points ?? [];
  const first = points[0];
  const last = points[points.length - 1];
  const startMs = first?.atMs ?? 0;
  const endMs = Math.max(last?.atMs ?? 1, startMs + 1);
  const values = points.flatMap((point) => point.cumUsd === null ? [] : [point.cumUsd]);
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const pad = Math.max((hi - lo) * 0.12, 1);
  const min = lo - pad;
  const max = hi + pad;
  const x = (ms: number) => 72 + (ms - startMs) / (endMs - startMs) * 560;
  const y = (usd: number) => 18 + (max - usd) / (max - min) * 182;
  let path = "";
  let connected = false;
  for (const point of points) {
    if (point.cumUsd === null) { connected = false; continue; }
    path += `${connected ? "H" : "M"}${x(point.atMs).toFixed(1)}${connected ? "V" : ","}${y(point.cumUsd).toFixed(1)}`;
    connected = true;
  }
  const hovered = hover === null ? null : points.reduce<(typeof points)[number] | null>((best, point) => point.atMs <= hover ? point : best, null);
  const emptyText = result?.totalFills === 0
    ? mode === "live" ? "No live trades recorded yet" : "No paper trades recorded yet"
    : result?.fills === 0 ? "No trades in this period" : null;

  return (
    <section aria-labelledby={titleId} className="my-4 border-y-2 border-line-soft py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h4 id={titleId} className="text-sm">Your trading P&amp;L</h4>
        <div className="flex items-center gap-2">
          <div role="group" aria-label="P&L environment" className="flex border-2 border-line">
            {(["paper", "live"] as const).map((item) => (
              <Button key={item} variant="ghost" aria-pressed={mode === item} onClick={() => { setMode(item); setHover(null); }} className={cn("min-h-11 rounded-none px-3 font-mono text-xs", mode === item ? "bg-ink text-paper hover:bg-ink hover:text-paper" : "bg-paper text-ink")}>
                {item === "paper" ? "PAPER" : "LIVE · real funds"}
              </Button>
            ))}
          </div>
          <Button variant="outline" size="icon" aria-label="Refresh P&L" title="Refresh P&L" disabled={q.isFetching} onClick={() => void q.refetch()}><RefreshCw className={cn(q.isFetching && "animate-spin motion-reduce:animate-none")} /></Button>
        </div>
      </div>
      <div role="group" aria-label="P&L time range" className="mt-3 grid grid-cols-4 border-2 border-line sm:flex sm:w-fit">
        {REPORT_RANGES.map((item) => (
          <Button key={item} variant="ghost" aria-pressed={range === item} onClick={() => { setRange(item); setHover(null); }} className={cn("min-h-11 rounded-none px-2 font-mono text-xs sm:px-4", range === item ? "bg-ink text-paper hover:bg-ink hover:text-paper" : "bg-paper text-ink")}>
            {REPORT_RANGE_LABELS[item]}
          </Button>
        ))}
      </div>
      {q.isError ? (
        <p role="alert" className="mt-4 text-sm">Your P&amp;L could not be read. <Button variant="link" onClick={() => void q.refetch()}>Retry</Button></p>
      ) : !result ? <p role="status" className="mt-4 min-h-56 font-mono text-sm text-ink-muted">Reading your P&amp;L.</p> : (
        <div className="mt-4 grid min-w-0 gap-4 lg:grid-cols-[minmax(180px,1fr)_minmax(0,3fr)]">
          <div className="min-w-0" aria-live="polite">
            <p className="font-mono text-xs text-ink-muted">{mode === "paper" ? "PAPER" : "LIVE · real funds"} net P&amp;L</p>
            <p className="mt-1 break-words font-mono text-2xl tabular-nums" data-testid="report-pnl-total">{money(result.netUsd)}</p>
            <p className="mt-1 font-mono text-xs text-ink-muted">{REPORT_RANGE_LABELS[range]} · USD</p>
            <dl className="mt-4 space-y-2 font-mono text-xs">
              <div><dt className="text-ink-muted">Realised after fees</dt><dd>{money(result.realisedUsd)}</dd></div>
              <div><dt className="text-ink-muted">Open P&amp;L change</dt><dd>{money(result.openChangeUsd)}</dd></div>
              <div><dt className="text-ink-muted">Fills in period</dt><dd>{result.fills}</dd></div>
            </dl>
          </div>
          <div className="min-w-0">
            <svg viewBox="0 0 660 232" role="img" aria-label={`${mode === "paper" ? "Paper" : "Live"} P&L, ${REPORT_RANGE_LABELS[range]}`} className="block aspect-[660/232] w-full touch-pan-y bg-bg-sunk font-mono" onPointerMove={(event) => {
              const bounds = event.currentTarget.getBoundingClientRect();
              const position = ((event.clientX - bounds.left) / bounds.width * 660 - 72) / 560;
              setHover(startMs + Math.max(0, Math.min(1, position)) * (endMs - startMs));
            }} onPointerLeave={() => setHover(null)}>
              {[hi, 0, ...(lo < 0 ? [lo] : [])].filter((value, index, array) => array.indexOf(value) === index).map((value) => (
                <g key={value}>
                  <line x1={72} x2={632} y1={y(value)} y2={y(value)} stroke="var(--line-soft)" strokeDasharray={value === 0 ? undefined : "3 4"} />
                  <text x={64} y={y(value) + 4} textAnchor="end" fontSize={11} fill="var(--fg-muted)">{money(value)}</text>
                </g>
              ))}
              <path d={path} fill="none" stroke={VENUE_LINE_COLOUR.user} strokeWidth={3} strokeDasharray={mode === "paper" ? "6 5" : undefined} />
              {hovered?.cumUsd != null && <circle cx={x(hovered.atMs)} cy={y(hovered.cumUsd)} r={4} fill={VENUE_LINE_COLOUR.user} />}
              <text x={72} y={222} fontSize={11} fill="var(--fg-muted)">{new Date(startMs).toISOString().slice(0, 10)}</text>
              <text x={632} y={222} textAnchor="end" fontSize={11} fill="var(--fg-muted)">{new Date(endMs).toISOString().slice(0, 10)}</text>
            </svg>
            <p className="mt-2 min-h-4 font-mono text-xs text-ink-muted">{hovered ? `${stamp(hovered.atMs)} · ${money(hovered.cumUsd)}` : `${stamp(startMs)} to ${stamp(result.endMs)}`}</p>
            {emptyText && <p role="status" className="mt-2 text-sm">{emptyText}</p>}
            {result.incomplete && <p role="status" className="mt-2 text-sm text-tie">Valuation incomplete: an open position has no usable price.</p>}
            {result.stale && <p role="status" className="mt-2 text-xs text-ink-muted">Some prices are stale.</p>}
          </div>
        </div>
      )}
    </section>
  );
}