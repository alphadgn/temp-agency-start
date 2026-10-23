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
