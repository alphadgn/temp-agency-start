import { Link } from "@tanstack/react-router";
import { VenueSurface } from "@/components/VenueSurface";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";

import { readFunds } from "@/lib/funds.functions";
import { surfaceVenueOf } from "@/lib/venue-style";

/**
 * The money, as the venue itself reports it. Nothing is invented and
 * no opening gift: what is shown here is what the holder actually has.
 */

const LABEL: Record<"polymarket" | "kraken" | "robinhood", string> = {
  polymarket: "Prediction market",
  kraken: "Kraken",
  robinhood: "Robinhood",
};

const SETUP: Record<"polymarket" | "kraken" | "robinhood", { to: string; label: string }> = {
  polymarket: { to: "/live-trading", label: "Set up the prediction market" },
  kraken: { to: "/live-trading", label: "Connect Kraken" },
  robinhood: { to: "/live-trading", label: "Connect Robinhood" },
};

function usd(value: number): string {
  return `$${value.toFixed(2)}`;
}

export function FundsPanel() {
  const read = useServerFn(readFunds);
  const query = useQuery({
    queryKey: ["funds"],
    queryFn: () => read({ data: undefined }),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  const rows = query.data ?? [];

  return (
    <section className="border-2 border-line bg-paper p-5">
      <h2 className="stencil text-ink-muted">Funds</h2>
      {query.isLoading ? (
        <p className="mt-3 font-mono text-sm">Reading the venues.</p>
      ) : (
        <div className="mt-3 grid gap-px bg-line sm:grid-cols-2">
          {rows.map((f) => (
            <VenueSurface as="div" key={f.venue} venue={surfaceVenueOf(f.venue)} className="bg-paper p-4">
              <p className="stencil text-ink-muted">{LABEL[f.venue]}</p>
              {f.balanceUsd === null ? (
                <>
                  <p className="mt-1 font-mono text-2xl font-bold">
                    {f.connected ? "unknown" : "not connected"}
                  </p>
                  <p className="mt-1 font-mono text-xs text-ink-muted">{f.reason}</p>
                  <Link
                    to={SETUP[f.venue].to}
                    className="stencil mt-3 inline-block border-2 border-line px-3 py-2"
                  >
                    {SETUP[f.venue].label}
                  </Link>
                </>
              ) : (
                <>
                  <p className="mt-1 font-mono text-2xl font-bold">{usd(f.balanceUsd)}</p>
                  <p className="mt-1 font-mono text-xs text-ink-muted">
                    {usd(f.availableUsd ?? 0)} free to spend, {usd(f.committedUsd)} promised to
                    orders already waiting
                  </p>
                  {f.staleNote && (
                    <p className="mt-1 font-mono text-[11px] text-ink-faint">{f.staleNote}</p>
                  )}
                </>
              )}
            </VenueSurface>
          ))}
        </div>
      )}
      <p className="mt-3 text-xs text-ink-muted">
        Every figure is read straight from the venue and refreshed every minute. A TEMP can only
        propose a trade the free balance covers.
      </p>
    </section>
  );
}
