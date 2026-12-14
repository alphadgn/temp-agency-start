import { pairAvailable, STRATEGY_VENUES, type AssetGroupId, type StrategyVenue } from "@/domain/strategy-sources";

/**
 * The asset class bar at the top of the Strategy pages. Pure.
 *
 * A class either opens an existing Strategy category (`category`), whose
 * venues come from the registry, or has nothing to choose yet and says so in
 * `empty`. A class never invents a venue, a strategy or a setting: the bar
 * only decides what is shown, never what can trade.
 */
export type AssetClassId = "stocks" | "crypto" | "futures" | "forex" | "bonds" | "etfs" | "prediction";

export interface AssetClass {
  readonly id: AssetClassId;
  readonly label: string;
  /** The Strategy category this class opens; null = nothing to choose yet. */
  readonly category: AssetGroupId | null;
  /** Shown instead of choices when `category` is null. */
  readonly empty: string | null;
  /** Whether the empty notice points to Trading Configuration (a provider exists there for this class). */
  readonly settingsLink: boolean;
}

const NO_VENUE = "No active exchange or broker is connected for this asset class, so there is nothing to choose or arm here.";

export const ASSET_CLASSES: readonly AssetClass[] = [
  { id: "stocks", label: "Stocks", category: null, empty: "No strategy for Stocks is available yet, so there is nothing to choose or arm here. Robinhood Agentic is set up in Trading Configuration.", settingsLink: true },
  { id: "crypto", label: "Crypto", category: "crypto", empty: null, settingsLink: false },
  { id: "futures", label: "Futures", category: null, empty: "Kraken perpetuals are preview only and live trading is not active, so there is nothing to choose or arm here.", settingsLink: false },
  { id: "forex", label: "Forex", category: null, empty: NO_VENUE, settingsLink: false },
  { id: "bonds", label: "Bonds", category: null, empty: NO_VENUE, settingsLink: false },
  { id: "etfs", label: "ETFs", category: null, empty: "No strategy for ETFs is available yet, so there is nothing to choose or arm here. Robinhood Agentic is set up in Trading Configuration.", settingsLink: true },
  { id: "prediction", label: "Prediction markets", category: "prediction", empty: null, settingsLink: false },
];

export function assetClassById(id: string | null | undefined): AssetClass | null {
  return ASSET_CLASSES.find((c) => c.id === id) ?? null;
}

/** The class a Strategy category page belongs to, so its pill shows as selected. */
export function assetClassOfCategory(categoryId: string | null | undefined): AssetClass | null {
  return ASSET_CLASSES.find((c) => c.category !== null && c.category === categoryId) ?? null;
}

/** The venues to offer once a class is picked: only those with a strategy for its category. */
export function assetClassVenues(cls: AssetClass | null): StrategyVenue[] {
  if (!cls || cls.category === null) return [];
  const category = cls.category;
  return STRATEGY_VENUES.filter((v) => pairAvailable(v.id, category));
}
