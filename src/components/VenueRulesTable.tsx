import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import type { RulesVenue, VenueRules } from "@/domain/venue-rules";
import { readVenueRules } from "@/lib/venues.functions";
import { VenueSurface } from "@/components/VenueSurface";

const NAMES: Record<RulesVenue, string> = { kraken: "Kraken", robinhood: "Robinhood", kalshi: "Kalshi" };
const INSTRUMENT: Record<VenueRules["instrument"], string> = { spot: "Spot", event_contract: "Event contracts", perp: "Perps" };

const n = (v: number | null, suffix = "") => (v === null ? "not stated" : `${v}${suffix}`);
const time = (ms: number | null) => (ms === null ? "not read" : `${new Date(ms).toISOString().slice(11, 16)} UTC`);

/**
 * The trade rules each venue and instrument uses, as read from the venue.
 * One block per venue in its own colour; a venue that cannot be read says
 * why ("not available, not connected"), never a made-up value.
 */
export function VenueRulesTable({ venue, title = "Venue rules used" }: { venue: RulesVenue | null; title?: string }) {
  const readFn = useServerFn(readVenueRules);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["venue-rules", venue],
    queryFn: () => readFn({ data: { venue } }),
    staleTime: 5 * 60_000,
  });
  const venues: RulesVenue[] = venue ? [venue] : ["kraken", "robinhood", "kalshi"];
  return (
    <section className="mt-6" aria-labelledby={`venue-rules-${venue ?? "all"}`}>
      <h2 id={`venue-rules-${venue ?? "all"}`} className="text-xl">{title}</h2>
      <p className="mt-1 max-w-2xl text-xs text-ink-muted">
        Every strategy sizes orders through these rules: size step, price tick, minimums and fees for the venue the order goes to.
      </p>
      {isLoading && <p className="mt-2 font-mono text-xs text-ink-muted">Reading the venues.</p>}
      {error && (
        <p role="alert" className="mt-2 font-mono text-xs text-tie">
          The venue rules could not be read: {error instanceof Error ? error.message : "unknown error"}.{" "}
          <button type="button" className="underline" onClick={() => void refetch()}>Retry</button>
        </p>
      )}
      {data &&
        venues.map((v) => {
          const rows = data.filter((r) => r.venue === v);
          if (rows.length === 0) return null;
          return (
            <VenueSurface key={v} venue={v} className="panel mt-3 overflow-x-auto p-3">
              <h3 className="stencil">{NAMES[v]}</h3>
              <table className="mt-2 w-full min-w-[720px] border-collapse font-mono text-[11px]">
                <thead>
                  <tr className="border-b-2 border-line text-left">
                    {["Instrument", "Symbol", "Size step", "Tick", "Order min", "Value min", "Maker / taker", "Fee formula", "Leverage", "Margin", "Stops", "Read"].map((h) => (
                      <th key={h} className="px-1.5 py-1 font-semibold">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={`${r.instrument}:${r.symbol}`} className="border-b border-line-soft align-top">
                      <td className="px-1.5 py-1">{INSTRUMENT[r.instrument]}</td>
                      <td className="px-1.5 py-1">
                        {r.symbol}
                        {r.category ? <span className="block text-ink-muted">{r.category}</span> : null}
                        {r.limitsNote ? <span className="block text-ink-muted">{r.limitsNote}</span> : null}
                      </td>
                      {r.available ? (
                        <>
                          <td className="px-1.5 py-1">{n(r.sizeStep)}</td>
                          <td className="px-1.5 py-1">{n(r.priceTick)}</td>
                          <td className="px-1.5 py-1">{n(r.orderMin)}</td>
                          <td className="px-1.5 py-1">{n(r.costMin)}</td>
                          <td className="px-1.5 py-1">{r.makerFeePct === null && r.takerFeePct === null ? "not stated" : `${n(r.makerFeePct, "%")} / ${n(r.takerFeePct, "%")}`}</td>
                          <td className="px-1.5 py-1">
                            {r.feeFormula}
                            <FeeLinks links={r.feeSources} />
                          </td>
                          <td className="px-1.5 py-1">{r.leverageCap === 1 ? "none (1x)" : r.leverageCap === null ? "not stated" : `${r.leverageCap}x app cap`}{r.venueLeverageMax ? ` (venue offers ${r.venueLeverageMax}x)` : ""}</td>
                          <td className="px-1.5 py-1">{r.marginMode ?? "not stated"}</td>
                          <td className="px-1.5 py-1">{r.stopNote}</td>
                          <td className="px-1.5 py-1">{time(r.readAtMs)}</td>
                        </>
                      ) : (
                        <td className="px-1.5 py-1" colSpan={10}>
                          {r.reason}
                          {r.leverageCap !== null ? `; app limits: ${r.leverageCap}x leverage cap, ${r.marginMode ?? ""} margin; stops: ${r.stopNote}` : ""}
                          {r.feeFormula !== "not available" ? <span className="block">Published fees: {r.feeFormula}</span> : null}
                          <FeeLinks links={r.feeSources} />
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-[11px] text-ink-muted">Source: {[...new Set(rows.map((r) => r.source))].slice(0, 3).join("; ")}{rows.length > 3 ? "; and the other series listed" : ""}</p>
            </VenueSurface>
          );
        })}
    </section>
  );
}

function FeeLinks({ links }: { links?: readonly string[] | undefined }) {
  if (!links || links.length === 0) return null;
  return (
    <span className="block">
      {links.map((u, i) => (
        <span key={u}>
          {i > 0 && " · "}
          <a href={u} target="_blank" rel="noopener noreferrer" className="underline">
            {new URL(u).pathname.split("/").filter(Boolean).pop()}
          </a>
        </span>
      ))}
    </span>
  );
}
