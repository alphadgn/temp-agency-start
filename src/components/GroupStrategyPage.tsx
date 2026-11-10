import { Link } from "@tanstack/react-router";

import { VenueChip, VenueSurface } from "@/components/VenueSurface";
import { EventEdgePanel } from "@/components/EventEdgePanel";
import { assetGroupById } from "@/domain/asset-groups";
import type { StrategySource } from "@/domain/strategy-sources";

const STATUS: Record<string, string> = { live: "live", paper: "paper only", read: "connected for reads", later: "later" };

/** The probability-edge section of a venue/category page. */
export function GroupStrategyPage({ source }: { source: StrategySource }) {
  const group = assetGroupById(source.group);
  return (
    <section id={source.anchor} aria-label={source.label} className="mt-6 scroll-mt-4">
      <VenueSurface venue={source.venue} className="panel p-4">
        <h2 className="text-xl">{source.label}</h2>
        <p className="mt-2 max-w-3xl text-sm">{source.intro}</p>
      </VenueSurface>
      {group && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <section className="panel p-4" aria-labelledby="group-venues">
            <h2 id="group-venues" className="text-base">{group.label}: where it trades</h2>
            <p className="mt-1 text-sm text-ink-muted">{group.assets.join(", ")}</p>
            <ul className="mt-3 space-y-2">
              {group.venues.map((v) => (
                <li key={v.venue + v.what} className="font-mono text-xs">
                  <VenueChip venue={v.venue} /> <span className="ml-1">{v.what}</span> · <span className="stencil">{STATUS[v.status]}</span>
                  {v.note && <p className="mt-1 text-[11px] text-ink-muted">{v.note}</p>}
                </li>
              ))}
            </ul>
          </section>
          <section className="panel p-4" aria-labelledby="group-indicators">
            <h2 id="group-indicators" className="text-base">Default indicators</h2>
            <p className="mt-1 text-sm text-ink-muted">{group.approach}</p>
            <ul className="mt-3 list-disc pl-5 text-sm">
              {group.indicators.map((i) => <li key={i}>{i}</li>)}
            </ul>
          </section>
        </div>
      )}
      {source.template === "prediction" && (
        <section className="panel mt-6 p-4">
          <h2 className="text-base">Polymarket today</h2>
          <p className="mt-1 text-sm">
            The probability-edge rules already run on Polymarket through the strategies on{" "}
            <Link to="/strategy/$venue/$category" params={{ venue: "user-data", category: "prediction" }} className="underline">User data · Prediction markets</Link>: model probability vs price, the
            edge floor, liquidity, volume and days to resolution, with the most a contract can lose equal to its cost. Kalshi event contracts are
            read with your Kalshi key; placing them is not built yet.
          </p>
        </section>
      )}
      {source.template === "prediction" && source.venue === "kalshi" && <EventEdgePanel />}
    </section>
  );
}

