/**
 * The Strategies page backtest chart: saved backtests plus the holder's own
 * live and paper fills, filtered and windowed. Pure.
 *
 * Colours follow the venue rule: a line is always its venue's colour; when
 * several lines share a venue they differ by dash pattern and shade, never by
 * another venue's colour.
 */

export type ChartVenue = "kraken" | "robinhood" | "kalshi";
export type ChartSource = "live" | "paper" | "backtest";

export interface ChartPoint {
  readonly t: number;
  readonly pnl: number;
}

export interface ChartSeries {
  readonly id: string;
  readonly label: string;
  /** Filter group: the strategy this line belongs to. */
  readonly strategy: string;
  readonly venue: ChartVenue;
  readonly assets: readonly string[];
  readonly source: ChartSource;
  readonly points: readonly ChartPoint[];
  /** Backtest lines from the founder review set are off unless asked for. */
  readonly extra?: boolean;
}

export const CHART_RANGES = [
  { key: "1h", label: "1h", ms: 3_600_000 },
  { key: "4h", label: "4h", ms: 4 * 3_600_000 },
  { key: "8h", label: "8h", ms: 8 * 3_600_000 },
  { key: "24h", label: "24h", ms: 24 * 3_600_000 },
  { key: "7d", label: "7d", ms: 7 * 86_400_000 },
  { key: "30d", label: "30d", ms: 30 * 86_400_000 },
  { key: "1y", label: "1y", ms: 365 * 86_400_000 },
  { key: "all", label: "All", ms: null },
] as const;
export type ChartRangeKey = (typeof CHART_RANGES)[number]["key"];

export const VENUE_COLOUR_VAR: Record<ChartVenue, string> = {
  kraken: "var(--venue-kraken)",
  robinhood: "var(--venue-robinhood)",
  kalshi: "var(--venue-kalshi)",
};

const DASHES = ["", "6 4", "2 3", "10 3 2 3", "1 4", "12 6"] as const;
const SHADES = [1, 0.7, 0.45] as const;

export interface LineStyle {
  readonly colour: string;
  readonly dash: string;
  readonly opacity: number;
}

/** Style per series id: venue colour always; dash, then shade, vary within a venue. */
export function lineStyles(series: readonly Pick<ChartSeries, "id" | "venue">[]): Map<string, LineStyle> {
  const n = new Map<ChartVenue, number>();
  const out = new Map<string, LineStyle>();
  for (const s of series) {
    const i = n.get(s.venue) ?? 0;
    n.set(s.venue, i + 1);
    out.set(s.id, { colour: VENUE_COLOUR_VAR[s.venue], dash: DASHES[i % DASHES.length]!, opacity: SHADES[Math.floor(i / DASHES.length) % SHADES.length]! });
  }
  return out;
}

export interface ChartFilter {
  readonly strategies: readonly string[] | null;
  readonly venues: readonly ChartVenue[];
  readonly assets: readonly string[] | null;
  readonly sources: readonly ChartSource[];
  readonly includeExtra: boolean;
}

export function filterSeries(all: readonly ChartSeries[], f: ChartFilter): ChartSeries[] {
  return all.filter((s) =>
    (f.strategies === null || f.strategies.includes(s.strategy)) &&
    f.venues.includes(s.venue) &&
    f.sources.includes(s.source) &&
    (f.assets === null || s.assets.some((a) => f.assets!.includes(a))) &&
    (f.includeExtra || !s.extra),
  );
}

export interface WindowedSeries extends ChartSeries {
  /** True when the window holds fewer than 2 points. */
  readonly tooLittle: boolean;
  readonly windowFrom: number;
  readonly windowTo: number;
}

/**
 * Live and paper lines show the last `range` up to now. A backtest line shows
 * the most recent `range` of the backtest (its own end), since a backtest
 * ends when its data ends. Values are rebased to 0 at the window start, so
 * each line reads as P&L within the window.
 */
export function windowSeries(s: ChartSeries, range: ChartRangeKey, nowMs: number): WindowedSeries {
  const r = CHART_RANGES.find((x) => x.key === range)!;
  const pts = [...s.points].sort((a, b) => a.t - b.t);
  const end = s.source === "backtest" ? pts.at(-1)?.t ?? nowMs : nowMs;
  if (r.ms === null || pts.length === 0) return { ...s, points: pts, tooLittle: pts.length < 2, windowFrom: pts[0]?.t ?? end, windowTo: end };
  const from = end - r.ms;
  let base = 0;
  for (const p of pts) if (p.t <= from) base = p.pnl;
  const inside = pts.filter((p) => p.t > from && p.t <= end).map((p) => ({ t: p.t, pnl: Math.round((p.pnl - base) * 100) / 100 }));
  const points = inside.length > 0 ? [{ t: from, pnl: 0 }, ...inside] : [];
  return { ...s, points, tooLittle: inside.length < 2, windowFrom: from, windowTo: end };
}

/**
 * Kraken/venue symbol to the asset the filter uses: "XBT/USDC", "XBTUSDC",
 * "XXBTZUSD" and "BTC-USD" are all "BTC"; "ETHUSDC" is "ETH".
 */
export function assetOfSymbol(symbol: string): string {
  let base = symbol.toUpperCase().split(/[/-]/)[0] ?? symbol;
  // Glued pairs: drop a trailing quote (Kraken also prefixes Z to fiat quotes).
  base = base.replace(/Z?(USDC|USDT|USD|EUR|GBP)$/, "") || base;
  const b = base.replace(/^X(?=XBT|ETH)/, "").replace(/^XX/, "X");
  return b === "XBT" ? "BTC" : b === "XETH" ? "ETH" : b;
}

/**
 * One filter button per strategy. The sweep and review backtests ran the
 * founder's saved Re-entry strategy (affa77c3) and the house Pullback and
 * Hedge Point, so their short keys and the saved strategy names are the same
 * strategy and share a button.
 */
export function strategyFilterName(name: string): string {
  const n = name.trim();
  if (/^re-?entry( strategy)?$/i.test(n)) return "Re-entry strategy";
  if (/^perfect pullback( strategy)?$/i.test(n)) return "Perfect Pullback";
  if (/hedge point/i.test(n) && /order[- ]?flow/i.test(n)) return "The Hedge Point (Order-flow)";
  return n;
}

/** Cumulative realised P&L from closing fills, starting at 0 at the first fill. */
export function realisedLine(fills: readonly { at: number; realisedUsd?: number | null }[]): ChartPoint[] {
  const s = [...fills].sort((a, b) => a.at - b.at);
  if (s.length === 0) return [];
  const out: ChartPoint[] = [{ t: s[0]!.at, pnl: 0 }];
  let cum = 0;
  for (const f of s) {
    if (typeof f.realisedUsd !== "number") continue;
    cum += f.realisedUsd;
    out.push({ t: f.at, pnl: Math.round(cum * 100) / 100 });
  }
  return out;
}
