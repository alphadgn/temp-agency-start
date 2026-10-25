import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { readReentryDryRun } from "@/lib/venues.functions";
import { VenueSurface } from "@/components/VenueSurface";

const NAMES = { kraken: "Kraken", robinhood: "Robinhood", kalshi: "Kalshi" } as const;
const money = (n: number | null) => (n === null ? "n/a" : `$${n.toFixed(n !== 0 && Math.abs(n) < 0.01 ? 4 : 2)}`);
const qty = (n: number | null) => (n === null ? "n/a" : n.toLocaleString("en-US", { maximumFractionDigits: 8 }));

/** The Re-entry stake sized through the one sizing module on all three venues, side by side. No order is placed. */
export function SizingDryRun() {
  const fn = useServerFn(readReentryDryRun);
  const q = useQuery({ queryKey: ["reentry-dry-run"], queryFn: () => fn(), staleTime: 60_000 });
  return (
    <section className="mt-8" aria-labelledby="dry-run-h">
      <h2 id="dry-run-h" className="text-xl">Re-entry dry run on three venues</h2>
      <p className="mt-1 max-w-3xl text-xs text-ink-muted">
        The same stake sized through the venue rules with live prices. Nothing is placed or checked with the venue. Kalshi has no spot market, so its column sizes the
        stake into the open daily threshold contract priced nearest 50c.
      </p>
      {q.isLoading && <p className="mt-2 font-mono text-xs text-ink-muted">Reading live prices.</p>}
      {q.error && (
        <p role="alert" className="mt-2 font-mono text-xs text-tie">
          {q.error instanceof Error ? q.error.message : "The dry run failed."}{" "}
          <button type="button" className="underline" onClick={() => void q.refetch()}>Retry</button>
        </p>
      )}
      {q.data && (
        <>
          <p className="mt-2 font-mono text-xs">
            Stake ${q.data.stakeUsd} from {q.data.stakeSource}. Read {new Date(q.data.readAt).toISOString().slice(11, 16)} UTC.{" "}
            <button type="button" className="underline" onClick={() => void q.refetch()}>Read again</button>
          </p>
          <div className="mt-3 grid gap-3 lg:grid-cols-3">
            {(["kraken", "robinhood", "kalshi"] as const).map((v) => (
              <VenueSurface key={v} venue={v} className="panel p-3 font-mono text-[11px]">
                <h3 className="stencil">{NAMES[v]}</h3>
                <ul className="mt-2 space-y-2">
                  {q.data.rows.filter((r) => r.venue === v).map((r) => (
                    <li key={r.symbol} className="border-t border-line-soft pt-2">
                      <p className="font-semibold">{r.coin} · {r.symbol} · {r.instrument}</p>
                      {r.ok ? (
                        <dl className="mt-1 grid grid-cols-2 gap-x-2">
                          <dt className="text-ink-muted">Price</dt><dd>{r.price}</dd>
                          <dt className="text-ink-muted">Size</dt><dd>{qty(r.qty)}</dd>
                          <dt className="text-ink-muted">Limit</dt><dd>{r.limitPrice}</dd>
                          <dt className="text-ink-muted">Cost</dt><dd>{money(r.costUsd)}</dd>
                          <dt className="text-ink-muted">Fee</dt><dd>{money(r.feeUsd)}</dd>
                        </dl>
                      ) : (
                        <p className="mt-1 text-tie">Refused: {r.reason}{r.price !== null ? ` (price ${r.price})` : ""}</p>
                      )}
                      <p className="mt-1 text-ink-muted">Minimums: {r.minimums}</p>
                      <p className="text-ink-muted">Rounding: {r.rounding}</p>
                      <p className="text-ink-muted">Fees: {r.feeText}</p>
                    </li>
                  ))}
                </ul>
              </VenueSurface>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
