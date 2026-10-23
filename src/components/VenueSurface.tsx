import type { ElementType, ReactNode } from "react";

import { cn } from "@/lib/utils";
import { venueChipClass, venueSurfaceClass, type SurfaceVenue } from "@/lib/venue-style";

/**
 * The single source of truth for venue colour-coding. Every Kraken-only or
 * Robinhood-only container renders through this, so a new component cannot
 * forget it. A null venue renders a neutral container.
 */
export function VenueSurface({
  venue,
  as,
  className,
  children,
  id,
}: {
  venue: SurfaceVenue | null;
  as?: ElementType;
  className?: string;
  children: ReactNode;
  id?: string;
}) {
  const Tag = as ?? "section";
  return (
    <Tag id={id} data-venue={venue ?? undefined} className={cn(className, venueSurfaceClass(venue))}>
      {children}
    </Tag>
  );
}

const LABEL: Record<string, string> = { kraken: "Kraken", robinhood: "Robinhood", kalshi: "Kalshi", polymarket: "Polymarket", paper: "Paper", both: "Kraken + Robinhood" };

/** A small venue chip for rows inside mixed or neutral containers. */
export function VenueChip({ venue, className }: { venue: string | null | undefined; className?: string }) {
  if (!venue) return null;
  return (
    <span className={cn("stencil inline-block border-2 border-line px-1.5 py-0.5 text-[10px]", venueChipClass(venue), className)}>
      {LABEL[venue] ?? venue}
    </span>
  );
}
