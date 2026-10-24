/** One selected-state variant for venue-specific controls. */
export function venueSelectedClass(venue: string): string {
  if (venue === "kraken") return "venue-selected-kraken";
  if (venue === "robinhood") return "venue-selected-robinhood";
  if (venue === "kalshi") return "venue-selected-kalshi";
  return "bg-lime text-ink";
}

export type SurfaceVenue = "kraken" | "robinhood" | "kalshi";

/**
 * The one background variant for a Kraken-only or Robinhood-only container.
 * Tokens inside are redefined for contrast; anything else stays neutral.
 */
export function venueSurfaceClass(venue: string | null | undefined): string {
  if (venue === "kraken") return "venue-surface-kraken";
  if (venue === "robinhood") return "venue-surface-robinhood";
  if (venue === "kalshi") return "venue-surface-kalshi";
  return "";
}

/** The small per-row chip for mixed or neutral containers. */
export function venueChipClass(venue: string | null | undefined): string {
  if (venue === "kraken") return "venue-chip-kraken";
  if (venue === "robinhood") return "venue-chip-robinhood";
  if (venue === "kalshi") return "venue-chip-kalshi";
  return "bg-sunk text-ink";
}

/** Narrows any venue string to one with its own colour; anything else is neutral. */
export function surfaceVenueOf(venue: string | null | undefined): SurfaceVenue | null {
  return venue === "kraken" || venue === "robinhood" || venue === "kalshi" ? venue : null;
}

/**
 * The selected-state fill for a venue-labelled tab or button: the venue's own
 * colour, or neutral paper for a source with no venue (User data). Never the
 * generic lime, which reads as Robinhood.
 */
export function venueTabClass(venue: string | null | undefined): string {
  const v = surfaceVenueOf(venue);
  return v ? venueSelectedClass(v) : "bg-paper text-ink";
}
