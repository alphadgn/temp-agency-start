import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import type { LineId, PerfLine } from "@/domain/performance";
import { signedMoney } from "@/domain/agent-card";
import { myPerformance, publicPerformance } from "@/lib/performance.functions";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";

/**
 * Collection performance. Inline SVG, step lines, same style as PnlChart.
 * LIVE lines: solid, thick, saturated. PAPER lines: dashed, muted. Every line
 * is also labelled, so colour is never the only cue.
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

function step(pts: { x: number; y: number }[]) {
  return pts.map((p, i) => (i === 0 ? `M${p.x.toFixed(1)},${p.y.toFixed(1)}` : `H${p.x.toFixed(1)}V${p.y.toFixed(1)}`)).join("");
}

export function CollectionChart() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const getPublic = useServerFn(publicPerformance);
  const getMine = useServerFn(myPerformance);
  const tableId = useId();
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverAt, setHoverAt] = useState<number | null>(null);

  const pub = useQuery({
    queryKey: ["perf-public"],
    queryFn: () => getPublic(),
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  });
  const mine = useQuery({
    queryKey: ["perf-mine", user?.id],
    queryFn: () => getMine(),
    enabled: !!user,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  });

  // Instant refetch when the holder's own record grows.
  useEffect(() => {
    if (!user) return;
    const ch = supabase
      .channel(`perf-${user.id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "employment_events", filter: `user_id=eq.${user.id}` },
        () => {
          void qc.invalidateQueries({ queryKey: ["perf-public"] });
          void qc.invalidateQueries({ queryKey: ["perf-mine"] });
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [user, qc]);

  const lines: PerfLine[] = useMemo(
    () => [...(pub.data?.lines ?? []), ...(user ? (mine.data?.lines ?? []) : [])],
    [pub.data, mine.data, user],
  );

  const W = 720;
  const H = 240;
  const PAD = { top: 14, right: 90, bottom: 30, left: 8 };
  const now = pub.data?.computedAt ?? Date.now();
  const all = lines.flatMap((l) => l.points);
  const t0 = all.length ? Math.min(...all.map((p) => p.atMs)) : now - 7 * 86_400_000;
  const t1 = Math.max(now, t0 + 3_600_000);
  let min = Math.min(0, ...all.map((p) => p.cumUsd));
  let max = Math.max(0, ...all.map((p) => p.cumUsd));
  if (min === 0 && max === 0) {
    min = -1;
    max = 1;
  }
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const x = (t: number) => PAD.left + ((t - t0) / (t1 - t0)) * iw;
  const y = (v: number) => PAD.top + (1 - (v - min) / (max - min)) * ih;

  const at = hoverAt;
  const valueAt = (l: PerfLine, t: number) => {
    let v = 0;
    for (const p of l.points) if (p.atMs <= t) v = p.cumUsd;
    return v;
  };

  const ok = pub.isSuccess && !pub.isError;
  const updated = pub.dataUpdatedAt ? new Date(pub.dataUpdatedAt).toLocaleTimeString() : null;

  return (
    <section className="panel p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-xl">Collection performance</h1>
        <span className="font-mono text-[11px] text-ink-muted">
          {pub.isError && updated
            ? `Last updated ${updated}: retrying`
            : updated
              ? (
                  <>
                    {ok && <span className="mr-1 inline-block h-2 w-2 animate-pulse bg-tie align-middle" aria-hidden />}
                    {ok ? "LIVE · " : ""}Updated {updated}
                  </>
                )
              : pub.isError
                ? "Could not load: retrying"
                : "Loading..."}
        </span>
      </div>
      <p className="mt-1 text-xs text-ink-muted">Cumulative realised P&L after fees, in USD. Real records only.</p>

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
          <text x={W - PAD.right + 8} y={y(0) + 6} fill="rgba(255,255,255,0.6)" fontSize={16} fontFamily="ui-monospace, monospace">$0</text>
          {all.length > 0 && (
            <>
              <text x={W - PAD.right + 8} y={y(max) + 12} fill="rgba(255,255,255,0.6)" fontSize={16} fontFamily="ui-monospace, monospace">{signedMoney(max)}</text>
              <text x={W - PAD.right + 8} y={y(min)} fill="rgba(255,255,255,0.6)" fontSize={16} fontFamily="ui-monospace, monospace">{signedMoney(min)}</text>
            </>
          )}
          {lines
            .filter((l) => l.points.length > 0)
            .map((l) => {
              const s = STYLE[l.id];
              const pts = [{ atMs: t0, cumUsd: 0 }, ...l.points, { atMs: t1, cumUsd: l.points[l.points.length - 1]!.cumUsd }];
              return (
                <path
                  key={l.id}
                  d={step(pts.map((p) => ({ x: x(p.atMs), y: y(p.cumUsd) })))}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={s.width}
                  strokeDasharray={s.dash}
                  opacity={s.mode === "paper" ? 0.75 : 1}
                />
              );
            })}
          <text x={PAD.left} y={H - 8} fill="rgba(255,255,255,0.55)" fontSize={16} fontFamily="ui-monospace, monospace">
            {new Date(t0).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
          </text>
          <text x={W - PAD.right} y={H - 8} textAnchor="end" fill="rgba(255,255,255,0.55)" fontSize={16} fontFamily="ui-monospace, monospace">
            {new Date(t1).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
          </text>
          {at !== null && at >= t0 && at <= t1 && (
            <line x1={x(at)} x2={x(at)} y1={PAD.top} y2={H - PAD.bottom} stroke="rgba(255,255,255,0.4)" pointerEvents="none" />
          )}
        </svg>
      </div>

      {at !== null && (
        <p className="mt-1 font-mono text-[11px]">
          {new Date(at).toLocaleString()}:{" "}
          {lines.map((l) => `${STYLE[l.id].label} ${STYLE[l.id].mode === "live" ? "LIVE" : "PAPER"} ${signedMoney(valueAt(l, at))}`).join(" · ")}
        </p>
      )}

      <ul className="mt-3 grid gap-1 font-mono text-[11px] sm:grid-cols-2">
        {lines.map((l) => {
          const s = STYLE[l.id];
          const last = l.points[l.points.length - 1]?.cumUsd;
          const empty =
            l.id === "robinhood_live" && !pub.data?.robinhoodConfigured
              ? "not connected yet"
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
                {l.points.length === 0 ? <span className="text-ink-muted">{empty}</span> : signedMoney(last ?? 0)}
              </span>
            </li>
          );
        })}
      </ul>

      <table id={tableId} className="sr-only">
        <caption>Cumulative realised P&L per line</caption>
        <tbody>
          {lines.flatMap((l) =>
            l.points.map((p) => (
              <tr key={`${l.id}-${p.atMs}`}>
                <td>{STYLE[l.id].label} {STYLE[l.id].mode}</td>
                <td>{new Date(p.atMs).toISOString()}</td>
                <td>{signedMoney(p.cumUsd)}</td>
              </tr>
            )),
          )}
        </tbody>
      </table>
    </section>
  );
}
