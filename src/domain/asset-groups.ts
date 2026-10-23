/**
 * Asset groups, modelled on Kalshi's catalogue. Pure, no imports.
 *
 * Each group lists the venues that can trade it and the indicators its
 * strategies use by default. The Strategy menu shows one section per group
 * (see `strategy-sources.ts`, each source names its group).
 */

export type GroupVenue = "kraken" | "robinhood" | "kalshi" | "polymarket";

export interface GroupVenueLine {
  readonly venue: GroupVenue;
  /** What this venue trades in the group, in plain words. */
  readonly what: string;
  /** live = the app can trade it with real money; paper = simulation only; read = connected for balances and data only; later = not built yet. */
  readonly status: "live" | "paper" | "read" | "later";
  readonly note?: string;
}

export interface AssetGroup {
  readonly id: "crypto" | "metals" | "energy" | "indices" | "prediction";
  readonly label: string;
  readonly assets: readonly string[];
  readonly approach: string;
  readonly indicators: readonly string[];
  readonly venues: readonly GroupVenueLine[];
}

const PERPS_LINE = (what: string): GroupVenueLine => ({
  venue: "kalshi",
  what,
  status: "read",
  note: "Kalshi Perps: settings and backtests are live; placing leveraged orders is blocked until isolated margin per position is possible (see the Kalshi Perps page).",
});

const TREND_MR = [
  "EMA crossover (fast over slow = long, under = short)",
  "RSI (period, overbought and oversold levels)",
  "ATR-based stop and target (ATR period, stop and target multiples)",
  "Session VWAP",
  "Funding-rate awareness (skip when expected funding over the hold is too high)",
];

export const ASSET_GROUPS: readonly AssetGroup[] = [
  {
    id: "crypto",
    label: "Crypto",
    assets: ["BTC", "ETH", "SOL"],
    approach: "Re-entry, Perfect Pullback and Short (paper) on spot; Kalshi Perps for long and short.",
    indicators: [
      "Distance from the mean (lookback, candle interval)",
      "RSI buy and sell levels",
      "EMA fast/slow, VWAP, swing high (Pullback)",
      "Stop-loss, take-profit, trailing stop, max hold, minimum profit to exit",
      "Spread, 24h volume and book depth floors",
      "Account risk budget (minimum account balance)",
    ],
    venues: [
      { venue: "kraken", what: "Spot, long only", status: "live" },
      PERPS_LINE("Perpetual futures, long and short"),
      { venue: "robinhood", what: "Spot, long only", status: "later", note: "Needs a Robinhood Crypto API key." },
    ],
  },
  {
    id: "metals",
    label: "Metals",
    assets: ["Gold", "Silver", "Platinum", "Palladium", "Copper", "Aluminum"],
    approach: "Trend and mean reversion on Kalshi Perps.",
    indicators: TREND_MR,
    venues: [PERPS_LINE("Perpetual futures, long and short")],
  },
  {
    id: "energy",
    label: "Energy",
    assets: ["WTI oil"],
    approach: "Trend and mean reversion on Kalshi Perps.",
    indicators: TREND_MR,
    venues: [PERPS_LINE("Perpetual futures, long and short")],
  },
  {
    id: "indices",
    label: "Indices",
    assets: ["US Tech 100", "US Large Cap"],
    approach: "Trend and mean reversion on Kalshi Perps.",
    indicators: TREND_MR,
    venues: [PERPS_LINE("Perpetual futures, long and short")],
  },
  {
    id: "prediction",
    label: "Prediction markets",
    assets: ["Event contracts"],
    approach: "Probability edge: buy a contract only when the model's probability beats the price by the minimum edge.",
    indicators: [
      "Model probability vs market price",
      "Minimum edge (points)",
      "Liquidity and 24h volume floors",
      "Time to resolution (min and max days)",
      "Capped-Kelly stake",
      "Max loss per contract = its cost",
    ],
    venues: [
      { venue: "polymarket", what: "Event contracts", status: "live" },
      { venue: "kalshi", what: "Event contracts", status: "read", note: "Kalshi balance is read with your key; event-contract orders are not built yet." },
    ],
  },
];

export function assetGroupById(id: string | null | undefined): AssetGroup | null {
  return ASSET_GROUPS.find((g) => g.id === id) ?? null;
}
