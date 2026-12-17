import { useState } from "react";

import { MarketOverlaysReadout } from "@/components/MarketOverlaysReadout";
import { PairAnalysisSummary } from "@/components/PairAnalysisSummary";
import { ResearcherReadings } from "@/components/ResearcherReadings";
import { VenueChip, VenueSurface } from "@/components/VenueSurface";
import type { ScanListRow } from "@/domain/scan-pipeline";
import { visibleScanRows } from "@/domain/scan-pipeline";

const LEAN: Record<string, string> = {
  long: "LEAN LONG",
  short: "LEAN SHORT",
  no_trade: "NO TRADE",
};
const STATE: Record<string, string> = { pass: "pass", fail: "fail", na: "n/a" };

const COPY = {
  kraken: {
    id: "market-conditions",
    title: "Current Market Conditions, NFA",
    intro:
      "Twice a day, at the London and New York bell scans, the app reads 20 Kraken USD pairs from public candles. The list starts with coins that have a setup, sorted by confidence. One tap shows all 20.",
    count: 20,
    others: "coins",
    source: "Kraken public data was not read.",
  },
  robinhood: {
    id: "stock-conditions",
    title: "Stocks and ETFs, NFA",
    intro:
      "On the same schedule the Intern reads 10 US stocks and ETFs from Robinhood's public market data and the Researcher runs the same gates. Stocks trade about 6.5 hours a day, so the 4h base uses session bars built from closed regular-session hour bars, and the comparison baseline is SPY. Outside market hours the quote is old, so the spread gate fails closed and no setup is named. Costs use the scan's standard 0.80% round trip. One tap shows all 10.",
    count: 10,
    others: "symbols",
    source: "Robinhood public data was not read.",
  },
} as const;

/**
 * Mobile-first reading of one venue's scan. Setups only until the holder
 * asks for the full list. Venue colour comes from VenueSurface.
 */
export function MarketConditionsList({
  rows,
  busy,
  error,
  onRefresh,
  notice,
  venue = "kraken",
}: {
  rows: readonly ScanListRow[];
  busy?: boolean;
  error?: string | null;
  onRefresh?: () => void;
  notice?: string | null;
  venue?: "kraken" | "robinhood";
}) {
  const copy = COPY[venue];
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const visible = visibleScanRows(rows, showAll);
  const setups = rows.filter((row) => row.setup && !row.unavailable).length;
  const updated = rows
    .map((row) => row.createdAt)
    .sort()
    .at(-1);

  return (
    <VenueSurface venue={venue} id={copy.id} className="panel mt-8 scroll-mt-24 p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-xl">{copy.title}</h2>
        <VenueChip venue={venue} />
      </div>
      <p className="mt-2 max-w-3xl text-sm">
        {copy.intro} Informational only. Not financial advice. Paper is the default. Nothing here
        places or proposes an order, and NO TRADE is a valid result.
      </p>
      {notice && (
        <p className="mt-2 border-2 border-line bg-bg-sunk p-2 font-mono text-xs">{notice}</p>
      )}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {onRefresh && (
          <button
            type="button"
            disabled={busy}
            onClick={onRefresh}
            className="stencil min-h-11 border-2 border-line bg-bg-sunk px-3 py-2 disabled:opacity-60"
          >
            {busy ? "Reading..." : "Update now"}
          </button>
        )}
        <button
          type="button"
          aria-pressed={showAll}
          onClick={() => setShowAll((value) => !value)}
          className="stencil min-h-11 border-2 border-line bg-bg-sunk px-3 py-2"
        >
          {showAll ? "Setups only" : `Show all ${copy.count}`}
        </button>
        <span className="font-mono text-[11px]">
          {setups} setup{setups === 1 ? "" : "s"}
          {updated ? ` · Updated ${updated.slice(0, 16).replace("T", " ")} UTC` : ""}
        </span>
        {error && <span className="font-mono text-xs">{error}</span>}
      </div>
      {rows.length === 0 ? (
        <p className="mt-3 border-2 border-line bg-bg-sunk p-3 text-sm">
          No reading yet. The first one arrives with the next bell scan.
        </p>
      ) : visible.length === 0 ? (
        <p className="mt-3 border-2 border-line bg-bg-sunk p-3 text-sm">
          No setups this run. Show all {copy.count} to see the other {copy.others}, including NO TRADE.
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {visible.map((row) => {
            const expanded = open === row.asset;
            return (
              <li key={row.asset} className="border-2 border-line bg-bg-sunk">
                <button
                  type="button"
                  className="min-h-11 w-full px-3 py-2 text-left"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : row.asset)}
                >
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="text-lg font-bold">
                      {row.asset} <span className="font-mono text-xs font-normal">{row.pair}</span>
                    </span>
                    <span className="font-mono text-xs">
                      {row.price === null ? "price unknown" : `$${row.price.toLocaleString()}`}
                    </span>
                  </span>
                  <span className="mt-1 block font-mono text-xs">
                    {row.name} ·{" "}
                    {row.unavailable
                      ? "UNAVAILABLE"
                      : `${LEAN[row.lean] ?? row.lean} · ${row.confidence}`}
                    {row.indicators.researcher?.verdict === "fail"
                      ? " · FAIL"
                      : row.indicators.researcher?.verdict === "pass"
                        ? " · PASS"
                        : ""}
                  </span>
                  {row.checks.length > 0 && (
                    <span className="mt-2 flex flex-wrap gap-1">
                      {row.checks.map((check) => (
                        <span
                          key={check.id}
                          className="border border-line px-1.5 py-0.5 font-mono text-[10px]"
                        >
                          {check.label} {STATE[check.state] ?? check.state}
                        </span>
                      ))}
                    </span>
                  )}
                </button>
                {expanded && (
                  <div className="border-t-2 border-line px-3 py-2 text-sm">
                    <p>{row.reason}</p>
                    {row.indicators.intern && row.indicators.intern.notes.length > 0 ? (
                      <p className="mt-2 border-2 border-line bg-paper p-2 font-mono text-[11px]">
                        Intern feed check, {row.indicators.intern.state}: {row.indicators.intern.notes.join(" ")}
                      </p>
                    ) : null}
                    <dl className="mt-2 grid grid-cols-2 gap-x-2 font-mono text-[11px]">
                      <dt>Entry idea</dt>
                      <dd>{row.entryIdea ?? "none"}</dd>
                      <dt>Invalidation</dt>
                      <dd>{row.invalidation ?? "none"}</dd>
                      <dt>RSI 14</dt>
                      <dd>{row.indicators.rsi14 ?? "unknown"}</dd>
                      <dt>Trend</dt>
                      <dd>{row.indicators.trend ?? "unknown"}</dd>
                      <dt>Volume vs 20</dt>
                      <dd>
                        {row.indicators.volumeRatio == null
                          ? "unknown"
                          : `${row.indicators.volumeRatio}x`}
                      </dd>
                    </dl>
                    {row.checks.length > 0 && (
                      <ul className="mt-2 space-y-1 font-mono text-[11px]">
                        {row.checks.map((check) => (
                          <li key={check.id}>
                            {check.label}: {check.detail}
                          </li>
                        ))}
                      </ul>
                    )}
                    {row.indicators.confluence ? (
                      <div className="mt-3 border-t-2 border-line pt-2">
                        <p className="stencil text-xs font-bold">
                          Confluence {row.indicators.confluence.score} / 5 ·{" "}
                          {row.indicators.confluence.grade}
                        </p>
                        <p className="mt-1 text-xs">Setup: {row.indicators.confluence.setup}</p>
                      </div>
                    ) : null}
                    <MarketOverlaysReadout overlays={row.indicators.overlays} />
                    {row.indicators.analysis ? (
                      <PairAnalysisSummary analysis={row.indicators.analysis} />
                    ) : null}
                    <ResearcherReadings packet={row.indicators.researcher} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </VenueSurface>
  );
}
