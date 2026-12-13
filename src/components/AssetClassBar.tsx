import { Link } from "@tanstack/react-router";

import { ASSET_CLASSES, assetClassById, assetClassVenues, type AssetClassId } from "@/domain/asset-classes";
import { venueTabClass } from "@/lib/venue-style";
import { cn } from "@/lib/utils";

/**
 * The asset class bar at the top of the Strategy pages. Nothing below it is
 * shown until a class is picked; picking one reveals only that class's
 * venues (in their own colours) or a plain notice that nothing trades it.
 * It only navigates: it never arms, saves or changes a strategy.
 */
export function AssetClassBar({ selected, venueId = null }: { selected: AssetClassId | null; venueId?: string | null }) {
  const cls = assetClassById(selected);
  const venues = assetClassVenues(cls);
  return (
    <nav aria-label="Asset class" className="mt-4">
      <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-2">
        {ASSET_CLASSES.map((c) => (
          <li key={c.id} className="shrink-0">
            <Link
              to="/strategy"
              search={{ asset: c.id }}
              aria-current={c.id === selected ? "true" : undefined}
              className={cn(
                "stencil flex min-h-11 items-center whitespace-nowrap rounded-full border-2 border-line px-4 text-xs",
                c.id === selected ? "bg-ink text-paper" : "bg-paper text-ink",
              )}
            >
              {c.label}
            </Link>
          </li>
        ))}
      </ul>
      {!cls ? (
        <p className="mt-2 text-sm text-ink-muted">Pick an asset class to see its venues and strategies.</p>
      ) : cls.category === null ? (
        <p className="mt-2 border-2 border-line bg-sunk p-3 text-sm" role="status">
          {cls.empty}
          {cls.settingsLink ? <> <Link to="/live-trading" className="underline">Open Live Trading Settings</Link>.</> : null}
        </p>
      ) : (
        <div className="mt-2">
          <p className="stencil text-[10px] text-ink-muted">{cls.label}: pick a venue</p>
          <ul className="mt-1 flex flex-wrap gap-2">
            {venues.map((v) => (
              <li key={v.id}>
                <Link
                  to="/strategy/$venue/$category"
                  params={{ venue: v.id, category: cls.category ?? "" }}
                  aria-current={v.id === venueId ? "page" : undefined}
                  data-venue={v.colour ?? undefined}
                  className={cn(
                    "stencil flex min-h-11 items-center gap-2 border-line px-3 text-xs",
                    venueTabClass(v.colour),
                    v.id === venueId ? "border-4" : "border-2",
                  )}
                >
                  {v.label}
                  {v.id === venueId ? <span aria-hidden>●</span> : null}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </nav>
  );
}
