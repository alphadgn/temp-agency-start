import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { MarketConditionsList } from "@/components/MarketConditionsList";
import { RouteError } from "@/components/RouteStates";
import { SectionTabs } from "@/components/SectionTabs";
import { bestSetup } from "@/domain/intern";
import { scanListRowFromStored, type ScanListRow } from "@/domain/scan-pipeline";
import { SIGNALS_LABEL } from "@/domain/signal-access";
import { useAuth } from "@/lib/auth";
import { signalReasonText } from "@/domain/signal-intake";
import { readSignalData, type HolderSignalRow, type InternReportView, type SignalCycle } from "@/lib/signal-data.functions";

export const Route = createFileRoute("/_authenticated/strategy/signals")({
  head: () => ({
    meta: [
      { title: "NFA trade signal data: TEMP Agency" },
      { name: "description", content: "Think Tank market reviews of 20 Kraken USD pairs and 10 US stocks and ETFs, for TEMP holders. Informational only, not financial advice." },
      { property: "og:title", content: "NFA trade signal data: TEMP Agency" },
      { property: "og:description", content: "Think Tank market reviews and incoming OptiTrade alerts for TEMP holders. Not financial advice." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: SignalsPage,
  errorComponent: RouteError,
});

function utc(iso: string): string {
  return `${new Date(iso).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function BellReviews({ cycles, unreadable }: { cycles: readonly SignalCycle[]; unreadable: boolean }) {
  return (
    <section id="bell-reviews" className="panel mt-6 scroll-mt-24 p-3 sm:p-4">
      <h3 className="text-lg">Bell reviews</h3>
      <p className="mt-1 max-w-3xl text-sm">
        Twice a day, before the London and New York opens, the Think Tank re-checks the scan and files a review. Counts are
        findings that passed, were sent back, or were struck.
      </p>
      {unreadable ? (
        <p role="alert" className="mt-3 font-mono text-xs text-tie">The bell reviews could not be read.</p>
      ) : cycles.length === 0 ? (
        <p className="mt-3 font-mono text-xs text-ink-muted">No bell review has been filed yet.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {cycles.map((c) => (
            <li key={c.id} className="border-2 border-line bg-paper p-2">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2">
                <span className="min-w-0 truncate font-mono text-xs">{utc(c.scheduledFor)}</span>
                <span className="stencil shrink-0 border-2 border-line px-1 text-[10px]">{c.status}</span>
              </div>
              <p className="mt-1 font-mono text-[11px] text-ink-muted">
                Passed {c.passedCount} · Sent back {c.sentBackCount} · Struck {c.strickenCount}
              </p>
              {c.reportSummary && <p className="mt-1 whitespace-pre-wrap break-words text-sm">{c.reportSummary}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const VENUE_NAME = { kraken: "Kraken top 20", robinhood: "Robinhood top 10 stocks and ETFs" } as const;

function InternFeed({ reports, unreadable }: { reports: readonly InternReportView[]; unreadable: boolean }) {
  return (
    <section id="intern-feed" aria-labelledby="intern-heading" className="panel mt-4 scroll-mt-24 p-3 sm:p-4">
      <h3 id="intern-heading" className="text-lg">Intern feed report</h3>
      <p className="mt-1 max-w-3xl text-sm">
        The Intern pulls the Kraken and Robinhood feeds in parallel and checks that each one is present and recent before the
        Researcher reads it. A stale 4h base is withheld. A missing quote or secondary bar is flagged and reads n/a. The Intern
        forms no trade idea and fills no missing value.
      </p>
      {unreadable ? (
        <p role="alert" className="mt-3 font-mono text-xs text-tie">The Intern's feed report could not be read.</p>
      ) : reports.length === 0 ? (
        <p className="mt-3 font-mono text-xs text-ink-muted">No feed report has been filed yet. The first one arrives with the next scan.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {reports.map((r) => (
            <li key={r.venue} className="border-2 border-line bg-paper p-2">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2">
                <span className="min-w-0 truncate text-sm font-bold">{VENUE_NAME[r.venue]}</span>
                <span className="shrink-0 font-mono text-[11px] text-ink-muted">{utc(r.updatedAt)}</span>
              </div>
              <p className="mt-1 break-words font-mono text-xs">{r.summary}</p>
              {r.issues.length > 0 && (
                <ul className="mt-2 space-y-1 font-mono text-[11px]">
                  {r.issues.map((issue) => (
                    <li key={issue.asset} className="break-words">{issue.asset}, {issue.state}: {issue.notes.join(" ")}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function makerRatioOf(row: ScanListRow): number | null {
  const checklist = (row.indicators as unknown as { checklist?: { makerRatio?: unknown } }).checklist;
  return typeof checklist?.makerRatio === "number" ? checklist.makerRatio : null;
}

function BestSetups({ kraken, robinhood }: { kraken: readonly ScanListRow[]; robinhood: readonly ScanListRow[] }) {
  const picks = [
    { venue: "kraken" as const, rows: kraken, href: "#market-conditions" },
    { venue: "robinhood" as const, rows: robinhood, href: "#stock-conditions" },
  ];
  return (
    <section id="best-setups" aria-labelledby="best-heading" className="panel mt-4 scroll-mt-24 p-3 sm:p-4">
      <h3 id="best-heading" className="text-lg">Best setup from each venue</h3>
      <p className="mt-1 max-w-3xl text-sm">
        The setup that cleared every gate with the highest confidence, then the best reward to risk after costs. No setup is a
        valid result. A recommendation only: it does not place or arm anything.
      </p>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {picks.map(({ venue, rows, href }) => {
          const best = bestSetup(rows, makerRatioOf);
          const ratio = best ? makerRatioOf(best) : null;
          return (
            <li key={venue} className="border-2 border-line bg-paper p-2">
              <p className="stencil text-[10px] text-ink-muted">{VENUE_NAME[venue]}</p>
              {rows.length === 0 ? (
                <p className="mt-1 font-mono text-xs">No reading stored yet.</p>
              ) : best ? (
                <>
                  <p className="mt-1 text-lg font-bold">{best.asset} <span className="font-mono text-xs font-normal">{best.lean === "long" ? "LEAN LONG" : "LEAN SHORT"} · {best.confidence}</span></p>
                  <p className="mt-1 break-words font-mono text-[11px]">
                    Price {best.price === null ? "unknown" : `$${best.price.toLocaleString()}`} · Invalidation {best.invalidation ?? "none"} · Reward to risk {ratio === null ? "unknown" : `${ratio.toFixed(2)}:1`}
                  </p>
                  {best.entryIdea && <p className="mt-1 text-sm">{best.entryIdea}</p>}
                </>
              ) : (
                <p className="mt-1 font-mono text-xs">No qualifying setup this run.</p>
              )}
              <a href={href} className="mt-2 inline-flex min-h-11 items-center font-mono text-xs underline">See the full list</a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function OptiTradeSignals({ signals, unreadable }: { signals: readonly HolderSignalRow[]; unreadable: boolean }) {
  const cell = (v: string | null) => v ?? "Not stated";
  return (
    <section id="optitrade-tradingview" aria-labelledby="optitrade-heading" className="panel mt-8 scroll-mt-24 p-3 sm:p-4">
      <h2 id="optitrade-heading" className="text-xl">OptiTrade / TradingView signals, NFA</h2>
      <p className="mt-2 max-w-3xl text-sm">
        Alerts sent by OptiTrade strategies on TradingView, listed as they arrive with the symbol, side, event and prices each
        one states. An alert is outside information for review, not a TEMP Agency trade idea, and it cannot place, propose or
        approve an order. A field the alert did not carry reads Not stated.
      </p>
      {unreadable ? (
        <p role="alert" className="mt-3 font-mono text-xs text-tie">The signal history could not be read.</p>
      ) : signals.length === 0 ? (
        <p className="mt-3 border-2 border-dashed border-line-soft p-3 font-mono text-xs text-ink-muted">No alerts have been received.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[820px] border-2 border-line font-mono text-xs">
            <thead className="bg-sunk text-left">
              <tr>
                {["Received", "Symbol", "Timeframe", "Strategy", "Side", "Event", "Details", "Status", "Check outcome"].map((h) => (
                  <th key={h} scope="col" className="stencil border-b-2 border-line px-2 py-1 text-[10px]">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {signals.map((s) => (
                <tr key={s.id} className="border-b border-line-soft align-top">
                  <td className="whitespace-nowrap px-2 py-1">{utc(s.receivedAt)}</td>
                  <td className="px-2 py-1">{cell(s.symbol)}</td>
                  <td className="px-2 py-1">{cell(s.timeframe)}</td>
                  <td className="px-2 py-1">{cell(s.strategy)}</td>
                  <td className="px-2 py-1">{cell(s.direction)}</td>
                  <td className="px-2 py-1">{cell(s.eventType)}</td>
                  <td className="px-2 py-1">{cell(s.details)}</td>
                  <td className="px-2 py-1">{s.status}</td>
                  <td className="px-2 py-1 font-sans">{signalReasonText(s.reason)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function SignalsPage() {
  const { user } = useAuth();
  const read = useServerFn(readSignalData);
  const q = useQuery({
    queryKey: ["signal-data", user?.id ?? null],
    queryFn: () => read(),
    enabled: !!user,
    refetchInterval: 5 * 60_000,
  });
  const data = q.data;
  const rows = (data?.rows ?? []).map((row) => scanListRowFromStored({ ...row, indicators: row.indicators as unknown as Record<string, unknown> }));
  const stockRows = (data?.equityRows ?? []).map((row) => scanListRowFromStored({ ...row, indicators: row.indicators as unknown as Record<string, unknown> }));

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="agency" />
      <h1 className="text-2xl">{SIGNALS_LABEL}</h1>
      <p className="mt-2 max-w-3xl text-sm">
        Market readings for TEMP holders. Informational only. Not financial advice. Nothing on this page places, proposes or
        approves an order.
      </p>

      {q.isPending && <p className="mt-6 font-mono text-xs text-ink-muted">Checking your TEMPs and reading the latest reviews...</p>}
      {q.isError && (
        <div role="alert" className="panel mt-6 p-4 text-sm">
          <p>The signal data could not be read.</p>
          <button type="button" onClick={() => void q.refetch()} className="stencil mt-2 min-h-11 border-2 border-line bg-paper px-3 py-2">Retry</button>
        </div>
      )}
      {data?.access === "unreadable" && (
        <div role="alert" className="panel mt-6 p-4 text-sm">
          <p>Your TEMP holdings could not be verified right now, so nothing is shown.</p>
          <button type="button" onClick={() => void q.refetch()} className="stencil mt-2 min-h-11 border-2 border-line bg-paper px-3 py-2">Retry</button>
        </div>
      )}
      {data?.access === "not_holder" && (
        <div className="panel mt-6 p-4 text-sm">
          <p>NFA trade signal data is for TEMP holders. Link a wallet that holds at least one TEMP.</p>
          <Link to="/hire" className="stencil mt-2 inline-flex min-h-11 items-center border-2 border-line bg-paper px-3 py-2">Your TEMPs</Link>
        </div>
      )}
      {data?.access === "allowed" && (
        <>
          <h2 className="mt-8 text-xl">Think Tank market reviews</h2>
          <InternFeed reports={data.internReports} unreadable={data.internUnreadable} />
          <BestSetups kraken={rows} robinhood={stockRows} />
          <MarketConditionsList rows={rows} notice={rows.length === 0 ? "No market review has been stored yet." : null} />
          <MarketConditionsList
            venue="robinhood"
            rows={stockRows}
            notice={data.internUnreadable ? "The stock readings could not be read." : stockRows.length === 0 ? "No stock review has been stored yet." : null}
          />
          <BellReviews cycles={data.cycles} unreadable={data.cyclesUnreadable} />
          <OptiTradeSignals signals={data.signals} unreadable={data.signalsUnreadable} />
        </>
      )}
    </main>
  );
}
