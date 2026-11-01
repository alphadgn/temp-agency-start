/**
 * Chart line colours, one rule for every chart (the Strategies backtest
 * chart, My Agent's Performance, the paper tournament and the home chart):
 * a line is always its venue's colour (Kraken purple, Robinhood yellow,
 * Kalshi green, User data grey). Lines sharing a venue differ by dash
 * pattern, then shade, never by another venue's colour. Pure.
 */

export type ChartVenueKey = "kraken" | "robinhood" | "kalshi" | "user";

export const CHART_VENUES: readonly { readonly id: ChartVenueKey; readonly label: string }[] = [
  { id: "kraken", label: "Kraken" },
  { id: "robinhood", label: "Robinhood" },
  { id: "kalshi", label: "Kalshi" },
  { id: "user", label: "User data" },
];

/** CSS values; the tokens hold the brand hex (#7132F5, #CCFF00, #00DD94, grey #8A909B). */
export const VENUE_LINE_COLOUR: Record<ChartVenueKey, string> = {
  kraken: "var(--venue-kraken)",
  robinhood: "var(--venue-robinhood)",
  kalshi: "var(--venue-kalshi)",
  user: "var(--venue-user)",
};

/**
 * The chart venue of a line. Holder-made strategies (CSV, spreadsheet or
 * text uploads) are User data whatever exchange they trade on, matching the
 * Strategy menu; house strategies take the exchange they trade on. Kalshi
 * kinds (perps, event edge) are Kalshi. Unknown falls back to Kraken, the
 * only live spot venue today.
 */
export function chartVenueOf(s: { readonly venue?: string | null; readonly source?: string | null; readonly kind?: string | null }): ChartVenueKey {
  if (s.source && s.source !== "house") return "user";
  if (s.kind === "perps" || s.kind === "event_edge") return "kalshi";
  const v = (s.venue ?? "").toLowerCase();
  if (v === "robinhood") return "robinhood";
  if (v === "kalshi") return "kalshi";
  if (v === "user" || v === "user-data") return "user";
  return "kraken";
}

const LIVE_DASHES = ["", "10 3", "2 3", "10 3 2 3", "1 4", "14 6"] as const;
const PAPER_DASHES = ["6 5", "2 4", "12 4 2 4", "1 5", "8 3 1 3", "16 6"] as const;
const SHADES = [1, 0.7, 0.45] as const;

export interface VenueLineStyle {
  readonly colour: string;
  readonly dash: string;
  readonly opacity: number;
  /** Robinhood yellow needs a thin dark outline to read on cream paper. */
  readonly halo: boolean;
}

/**
 * Style per line id: its venue colour always; within a venue the n-th line
 * gets the n-th dash pattern (live and paper have separate sets, so paper is
 * always dashed), then a lighter shade once the patterns run out.
 */
export function venueLineStyles(lines: readonly { readonly id: string; readonly venue: ChartVenueKey; readonly mode?: "live" | "paper" | "backtest" }[]): Map<string, VenueLineStyle> {
  const n = new Map<ChartVenueKey, number>();
  const out = new Map<string, VenueLineStyle>();
  for (const l of lines) {
    const i = n.get(l.venue) ?? 0;
    n.set(l.venue, i + 1);
    const set = l.mode === "paper" ? PAPER_DASHES : LIVE_DASHES;
    out.set(l.id, {
      colour: VENUE_LINE_COLOUR[l.venue],
      dash: set[i % set.length]!,
      opacity: SHADES[Math.floor(i / set.length) % SHADES.length]!,
      halo: l.venue === "robinhood",
    });
  }
  return out;
}
