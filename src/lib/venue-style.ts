/** One selected-state variant for venue-specific controls. */
export function venueSelectedClass(venue: string): string {
  if (venue === "kraken") return "venue-selected-kraken";
  if (venue === "robinhood") return "venue-selected-robinhood";
  return "bg-lime text-ink";
}