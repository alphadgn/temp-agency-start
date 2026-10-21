import { Link } from "@tanstack/react-router";
import { VenueSurface } from "@/components/VenueSurface";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";

import { readKrakenPortfolio } from "@/lib/portfolio.functions";
import { liveTradesSubline } from "@/domain/open-trades";

/**
 * The Kraken book, live. Cash, every coin held and what it would fetch at the
 * bid right now. It re-reads on its own, so a fill or a closed position shows
 * up here without a page reload. Nothing unpriced is counted in the total.
 */

function usd(value: number): string {
  return `${value < 0 ? "-" : ""}$${Math.abs(value).toFixed(2)}`;
}

function amount(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 8 });
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour12: false });
}

export function KrakenPortfolioPanel({
  className = "",
  showConnect = true,
}: {
  className?: string;
  /** Off where another panel on the page already offers "Connect Kraken". */
  showConnect?: boolean;
}) {
  const read = useServerFn(readKrakenPortfolio);
  const query = useQuery({
    queryKey: ["kraken-portfolio"],
    queryFn: () => read({ data: undefined }),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  const data = query.data ?? null;

  return (
    <VenueSurface venue="kraken" className={`border-2 border-line bg-paper p-5 ${className}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="stencil text-ink-muted">Kraken book</h2>
        {data && (
          <span className="font-mono text-[11px] text-ink-faint">
            read {clock(data.readAtIso)}, re-reads every minute
          </span>
        )}
      </div>

      {query.isLoading && <p className="mt-3 font-mono text-sm">Reading Kraken.</p>}

      {data && !data.connected && (
        <>
          <p className="mt-3 font-mono text-2xl font-bold">not connected</p>
          <p className="mt-1 font-mono text-xs text-ink-muted">{data.reason}</p>
          {showConnect && (
            <Link
              to="/live-trading"
              className="stencil mt-3 inline-block border-2 border-line px-3 py-2"
            >
              Connect Kraken
            </Link>
          )}
        </>
      )}

      {data && data.connected && (
        <>
          <div className="mt-3 grid gap-px bg-line sm:grid-cols-3">
            <div className="bg-paper p-4">
              <p className="stencil text-ink-muted">Portfolio value</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {data.totalUsd === null ? "unknown" : usd(data.totalUsd)}
              </p>
              <p className="mt-1 font-mono text-[11px] text-ink-faint">
                {data.pricedComplete
                  ? "cash plus every coin at the bid"
                  : "some holdings have no price and are left out"}
              </p>
            </div>
            <div className="bg-paper p-4">
              <p className="stencil text-ink-muted">Available balance</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {data.cashUsd === null ? "unknown" : usd(data.cashUsd)}
              </p>
              <p className="mt-1 font-mono text-[11px] text-ink-faint">
                {data.cashUsd === null ? data.reason : "free to spend at the venue"}
              </p>
            </div>
            <div className="bg-paper p-4">
              <p className="stencil text-ink-muted">Live trades</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {data.live === null ? "unknown" : data.live.liveTrades}
              </p>
              <p className="mt-1 font-mono text-[11px] text-ink-faint">
                {data.live === null
                  ? "open positions could not be read just now"
                  : liveTradesSubline(data.live, "Kraken")}
              </p>
            </div>
          </div>

          {data.holdings.length === 0 ? (
            <p className="mt-3 font-mono text-xs text-ink-muted">
              No coin is held at Kraken right now, so the book is cash only.
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto"><table className="w-full border-collapse font-mono text-sm">
              <thead>
                <tr className="border-b-2 border-line text-left">
                  <th className="stencil py-2 text-ink-muted">Asset</th>
                  <th className="stencil py-2 text-right text-ink-muted">Held</th>
                  <th className="stencil py-2 text-right text-ink-muted">Bid</th>
                  <th className="stencil py-2 text-right text-ink-muted">Worth</th>
                </tr>
              </thead>
              <tbody>
                {data.holdings.map((h) => (
                  <tr key={h.asset} className="border-b border-line-soft">
                    <td className="py-2">{h.asset}</td>
                    <td className="py-2 text-right tabular-nums">{amount(h.amount)}</td>
                    <td className="py-2 text-right tabular-nums">
                      {h.bidUsd === null ? "unpriced" : usd(h.bidUsd)}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {h.valueUsd === null ? (
                        <span className="text-ink-muted" title={h.reason}>
                          unpriced
                        </span>
                      ) : (
                        usd(h.valueUsd)
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </>
      )}

      <p className="mt-3 text-xs text-ink-muted">
        Every figure comes from Kraken at the moment shown. A holding with no bid is listed as
        unpriced and left out of the total rather than guessed at.
      </p>
    </VenueSurface>
  );
}
