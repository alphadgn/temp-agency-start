import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { DEFAULT_MARKET_RANGE, MARKET_RANGES, type MarketBucket, type MarketRange } from "@/domain/secondary-market";
import { collectionMarket } from "@/lib/collection-market.functions";
import { cn } from "@/lib/utils";

/**
 * The signed-out home chart: the TEMP collection on the secondary market
 * (OpenSea). Floor price is the main line, average sale price the dashed
 * line, volume and number of sales the bars. Public market data only; no
 * holder's trading result is ever shown here (that is My Agent's Performance).
 */

const RANGE_KEY = "temp-market-range";
const RANGE_LABEL: Record<MarketRange, string> = { "24h": "24H", "7d": "7D", "30d": "30D", "1y": "1Y", all: "ALL" };
const DAY = 86_400_000;
const FLOOR = "var(--chart-total)";
const BAR = "rgba(244,241,232,0.38)";
const mono = "ui-monospace, monospace";

function readRange(): MarketRange {
  try {
    const v = window.localStorage.getItem(RANGE_KEY);
    if (v && (MARKET_RANGES as readonly string[]).includes(v)) return v as MarketRange;
  } catch {
    // storage unavailable
  }
  return DEFAULT_MARKET_RANGE;
}

const amount = (n: number) => (n >= 1000 ? n.toLocaleString(undefined, { maximumFractionDigits: 0 }) : n >= 1 ? n.toLocaleString(undefined, { maximumFractionDigits: 2 }) : n.toLocaleString(undefined, { maximumSignificantDigits: 3 }));
const price = (n: number | null, symbol: string | null) => (n === null ? "unknown" : `${amount(n)}${symbol ? ` ${symbol}` : ""}`);
const usd = (n: number) => n.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: n >= 100 ? 0 : 2 });

function axisLabel(t: number, spanMs: number) {
  const d = new Date(t);
  if (spanMs <= DAY * 1.5) return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (spanMs <= 400 * DAY) return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short" });
}

function Stat({ label, value, note }: { label: string; value: string; note?: string | undefined }) {
  return (
    <div className="bg-paper p-2 sm:p-3">
      <div className="stencil text-[10px] text-ink-muted">{label}</div>
      <div className="mt-1 font-mono text-sm font-medium tabular-nums sm:text-base">{value}</div>
      {note && <div className="mt-0.5 font-mono text-[10px] text-ink-faint">{note}</div>}
    </div>
  );
}

export function CollectionChart() {
  const getMarket = useServerFn(collectionMarket);
  const tableId = useId();
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [range, setRangeState] = useState<MarketRange>(DEFAULT_MARKET_RANGE);

  useEffect(() => setRangeState(readRange()), []);
  const setRange = (r: MarketRange) => {
    setRangeState(r);
    setHover(null);
    try {
      window.localStorage.setItem(RANGE_KEY, r);
    } catch {
      // storage unavailable
    }
  };

  const q = useQuery({
    queryKey: ["collection-market", range],
    queryFn: () => getMarket({ data: { range } }),
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: true,
    placeholderData: (prev) => prev,
  });
  const m = q.data;
  const h = m?.headline;
  const sym = m?.symbol ?? null;
  const buckets: readonly MarketBucket[] = m?.buckets ?? [];

  const W = 720;
  const PAD = { top: 14, right: 96, left: 8 };
  const PRICE_H = 180;
  const BAR_H = 54;
  const GAP = 22;
  const H = PAD.top + PRICE_H + GAP + BAR_H + GAP + BAR_H + 26;
  const t0 = m?.startMs ?? Date.now() - 7 * DAY;
  const t1 = Math.max(m?.endMs ?? Date.now(), t0 + 60_000);
  const iw = W - PAD.left - PAD.right;
  const x = (t: number) => PAD.left + ((t - t0) / (t1 - t0)) * iw;

  const priceVals = buckets.flatMap((b) => [b.floor, b.avgPrice]).filter((v): v is number => v !== null);
  const hasPrice = priceVals.length > 0;
  let pMin = hasPrice ? Math.min(...priceVals) : 0;
  let pMax = hasPrice ? Math.max(...priceVals) : 1;
  if (pMin === pMax) {
    pMin = pMin * 0.9;
    pMax = pMax * 1.1 || 1;
  }
  const yP = (v: number) => PAD.top + (1 - (v - pMin) / (pMax - pMin)) * PRICE_H;
  const volTop = PAD.top + PRICE_H + GAP;
  const salesTop = volTop + BAR_H + GAP;
  const vMax = Math.max(0, ...buckets.map((b) => b.volume)) || 1;
  const sMax = Math.max(0, ...buckets.map((b) => b.sales)) || 1;
  const anySales = buckets.some((b) => b.sales > 0);

  const floorPath = (() => {
    let d = "";
    for (const b of buckets) {
      if (b.floor === null) continue;
      const xa = x(Math.max(b.startMs, t0)).toFixed(1);
      const xb = x(Math.min(b.endMs, t1)).toFixed(1);
      const y = yP(b.floor).toFixed(1);
      d += d ? `L${xa},${y}H${xb}` : `M${xa},${y}H${xb}`;
    }
    return d;
  })();
  const avgPts = buckets.filter((b) => b.avgPrice !== null).map((b) => `${x((b.startMs + b.endMs) / 2).toFixed(1)},${yP(b.avgPrice!).toFixed(1)}`);

  const hovered = hover === null ? null : buckets.find((b) => hover >= b.startMs && hover < b.endMs) ?? null;
  const updated = m?.lastReadAt ? new Date(m.lastReadAt).toLocaleString() : null;

  let status: string | null = null;
  if (q.isPending) status = "Loading...";
  else if (q.isError && !m) status = "Could not load the collection's market data. Retrying.";
  else if (m && !m.hasData && !m.configured) status = "Secondary-market data is not connected yet. It appears here once OpenSea access is set up.";
  else if (m && !m.hasData) status = "Waiting for the first OpenSea read. It runs about every 10 minutes.";

  const vol = (k: "24h" | "7d" | "30d" | "all") => {
    const v = h?.volume[k];
    return v ? price(v.amount, v.symbol) : "unknown";
  };

  return (
    <section className="panel p-3 sm:p-4" aria-label="Collection Performance">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base leading-tight sm:text-xl">Collection Performance</h2>
          <p className="mt-1 text-xs text-ink-muted">TEMP Agency on the secondary market (OpenSea): floor, sales and volume.</p>
        </div>
        <a
          href={m?.openseaUrl ?? "https://opensea.io/collection/tempagency"}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 border-2 border-line bg-paper px-2 py-1 font-mono text-[11px] hard-sm"
        >
          View on OpenSea ↗
        </a>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Range" className="flex border-2 border-line">
          {MARKET_RANGES.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={range === r}
              onClick={() => setRange(r)}
              className={cn("min-h-8 px-2.5 font-mono text-[11px]", range === r ? "bg-ink text-paper" : "bg-paper text-ink")}
            >
              {RANGE_LABEL[r]}
            </button>
          ))}
        </div>
        <span className="font-mono text-[11px] text-ink-muted">{updated ? `OpenSea read ${updated}` : ""}</span>
      </div>

      {status ? (
        <p className="mt-3 border-2 border-line-soft bg-sunk p-3 font-mono text-xs text-ink-muted">{status}</p>
      ) : m ? (
        <>
          <div className="collection-stats mt-3 border-2 border-line bg-line">
            <div className="grid grid-cols-2 gap-[2px] sm:grid-cols-4">
              <Stat label="Floor" value={price(h?.floor ?? null, h?.floorSymbol ?? null)} note={h?.floor == null ? "nothing listed" : h.floorUsd != null ? `≈ ${usd(h.floorUsd)}` : "USD not available"} />
              <Stat label="Volume 24h" value={vol("24h")} />
              <Stat label="Volume 7d" value={vol("7d")} />
              <Stat label="Volume 30d" value={vol("30d")} />
              <Stat label="Volume all-time" value={vol("all")} />
              <Stat label="Total sales" value={h?.totalSales == null ? "unknown" : h.totalSales.toLocaleString()} />
              <Stat label="Unique holders" value={h?.uniqueHolders == null ? "unknown" : h.uniqueHolders.toLocaleString()} note="of 2,222 TEMPs" />
              <Stat label="Listed" value={h?.listedCount == null ? "not available" : h.listedCount.toLocaleString()} note={h?.listedCount == null ? "OpenSea listings could not be read" : `${((h.listedCount / 2222) * 100).toFixed(1)}% of 2,222 TEMPs`} />
            </div>
          </div>

          {m.noSales && <p className="mt-3 font-mono text-sm">No secondary sales yet</p>}

          <div className="mt-3 bg-line p-1">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${W} ${H}`}
              className="block w-full touch-pan-y bg-[#0f141b]"
              role="img"
              aria-label="Collection floor price, average sale price, volume and sales over time"
              aria-describedby={tableId}
              onPointerMove={(e) => {
                const b = svgRef.current?.getBoundingClientRect();
                if (!b) return;
                const px = ((e.clientX - b.left) / b.width) * W;
                setHover(t0 + ((px - PAD.left) / iw) * (t1 - t0));
              }}
              onPointerLeave={() => setHover(null)}
            >
              <text x={PAD.left} y={PAD.top + 2} fill="rgba(255,255,255,0.55)" fontSize={13} fontFamily={mono}>
                Price{sym ? ` (${sym})` : ""}
              </text>
              {hasPrice ? (
                <>
                  <text x={W - PAD.right + 8} y={yP(pMax) + 12} fill="rgba(255,255,255,0.6)" fontSize={14} fontFamily={mono}>
                    {amount(pMax)}
                  </text>
                  <text x={W - PAD.right + 8} y={yP(pMin)} fill="rgba(255,255,255,0.6)" fontSize={14} fontFamily={mono}>
                    {amount(pMin)}
                  </text>
                  {floorPath && <path d={floorPath} fill="none" stroke={FLOOR} strokeWidth={3} />}
                  {avgPts.length > 1 && <polyline points={avgPts.join(" ")} fill="none" stroke={FLOOR} strokeWidth={1.75} strokeDasharray="5 4" opacity={0.8} />}
                  {avgPts.map((p) => {
                    const [cx, cy] = p.split(",");
                    return <circle key={p} cx={cx} cy={cy} r={3} fill="#0f141b" stroke={FLOOR} strokeWidth={1.5} />;
                  })}
                </>
              ) : (
                <text x={PAD.left + iw / 2} y={PAD.top + PRICE_H / 2} textAnchor="middle" fill="rgba(255,255,255,0.55)" fontSize={15} fontFamily={mono}>
                  No floor or sale price in this range
                </text>
              )}

              <text x={PAD.left} y={volTop - 6} fill="rgba(255,255,255,0.55)" fontSize={13} fontFamily={mono}>
                Volume{sym ? ` (${sym})` : ""}
              </text>
              <text x={W - PAD.right + 8} y={volTop + 12} fill="rgba(255,255,255,0.6)" fontSize={13} fontFamily={mono}>
                {anySales ? amount(vMax) : ""}
              </text>
              <text x={PAD.left} y={salesTop - 6} fill="rgba(255,255,255,0.55)" fontSize={13} fontFamily={mono}>
                Sales
              </text>
              <text x={W - PAD.right + 8} y={salesTop + 12} fill="rgba(255,255,255,0.6)" fontSize={13} fontFamily={mono}>
                {anySales ? sMax : ""}
              </text>
              <line x1={PAD.left} x2={W - PAD.right} y1={volTop + BAR_H + 0.5} y2={volTop + BAR_H + 0.5} stroke="rgba(255,255,255,0.2)" />
              <line x1={PAD.left} x2={W - PAD.right} y1={salesTop + BAR_H + 0.5} y2={salesTop + BAR_H + 0.5} stroke="rgba(255,255,255,0.2)" />
              {buckets.map((b) => {
                const xa = x(Math.max(b.startMs, t0));
                const w = Math.max(1, x(Math.min(b.endMs, t1)) - xa - 1);
                const vh = (b.volume / vMax) * BAR_H;
                const sh = (b.sales / sMax) * BAR_H;
                return (
                  <g key={b.startMs}>
                    {vh > 0 && <rect x={xa} y={volTop + BAR_H - vh} width={w} height={vh} fill={BAR} />}
                    {sh > 0 && <rect x={xa} y={salesTop + BAR_H - sh} width={w} height={sh} fill={BAR} />}
                  </g>
                );
              })}
              {!anySales && (
                <text x={PAD.left + iw / 2} y={volTop + BAR_H / 2 + 5} textAnchor="middle" fill="rgba(255,255,255,0.55)" fontSize={14} fontFamily={mono}>
                  {m.noSales ? "No secondary sales yet" : "No sales in this range"}
                </text>
              )}

              <text x={PAD.left} y={H - 8} fill="rgba(255,255,255,0.55)" fontSize={14} fontFamily={mono}>
                {axisLabel(t0, t1 - t0)}
              </text>
              <text x={W - PAD.right} y={H - 8} textAnchor="end" fill="rgba(255,255,255,0.55)" fontSize={14} fontFamily={mono}>
                {axisLabel(t1, t1 - t0)}
              </text>
              {hovered && (
                <rect x={x(Math.max(hovered.startMs, t0))} y={PAD.top} width={Math.max(1, x(Math.min(hovered.endMs, t1)) - x(Math.max(hovered.startMs, t0)))} height={salesTop + BAR_H - PAD.top} fill="rgba(255,255,255,0.08)" pointerEvents="none" />
              )}
            </svg>
          </div>

          {hovered && (
            <p className="mt-1 font-mono text-[11px]">
              {new Date(hovered.startMs).toLocaleString()} to {new Date(hovered.endMs).toLocaleString()}: floor {price(hovered.floor, sym)} · average sale{" "}
              {price(hovered.avgPrice, sym)} · volume {price(hovered.volume, sym)}
              {hovered.volumeUsd !== null && hovered.sales > 0 ? ` (≈ ${usd(hovered.volumeUsd)})` : ""} · {hovered.sales} sale{hovered.sales === 1 ? "" : "s"}
            </p>
          )}

          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px]" aria-label="Chart key">
            <li className="flex items-center gap-1.5">
              <svg width="24" height="8" aria-hidden className="bg-[#0f141b]">
                <line x1="0" x2="24" y1="4" y2="4" stroke={FLOOR} strokeWidth={3} />
              </svg>
              Floor price
            </li>
            <li className="flex items-center gap-1.5">
              <svg width="24" height="8" aria-hidden className="bg-[#0f141b]">
                <line x1="0" x2="24" y1="4" y2="4" stroke={FLOOR} strokeWidth={1.75} strokeDasharray="5 4" />
              </svg>
              Average sale price
            </li>
            <li className="flex items-center gap-1.5">
              <svg width="12" height="10" aria-hidden className="bg-[#0f141b]">
                <rect x="2" y="2" width="8" height="8" fill={BAR} />
              </svg>
              Volume and number of sales per period
            </li>
          </ul>
          <p className="mt-2 font-mono text-[10px] text-ink-faint">
            Prices in the currency OpenSea reports for this collection{sym ? ` (${sym})` : ""}, with USD where OpenSea gives a rate. Robinhood Chain. Read every 10 minutes and stored, so history keeps building.
            {m.otherCurrencySales > 0 ? ` ${m.otherCurrencySales} sale(s) in another currency are counted in sales but not in the price and volume lines.` : ""}
          </p>

          <div className="sr-only overflow-hidden">
            <table id={tableId}>
              <caption>Collection floor, average sale price, volume and sales by period</caption>
              <tbody>
                {buckets
                  .filter((b) => b.sales > 0 || b.floor !== null)
                  .map((b) => (
                    <tr key={b.startMs}>
                      <td>{new Date(b.startMs).toLocaleString()}</td>
                      <td>floor {price(b.floor, sym)}</td>
                      <td>average {price(b.avgPrice, sym)}</td>
                      <td>volume {price(b.volume, sym)}</td>
                      <td>{b.sales} sales</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </section>
  );
}
