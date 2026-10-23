import type { StrategyKind } from "@/domain/pullback";
import type { AssetGroup } from "@/domain/asset-groups";

export type AssetGroupId = AssetGroup["id"];

/**
 * The strategy sources, one entry per page. The Strategy tab's menu, the
 * /strategy/$source pages, the /strategy redirect and the Help Desk links are
 * all generated from this list: a new entry gets a menu item and a page with
 * no other change. Pure, no imports beyond types.
 *
 * - template "venue": the house strategies of `kinds`, coloured and wired to `venue`.
 * - template "builder": the upload / spreadsheet / plain-English builder and
 *   the holder's own strategies (neutral ink; each card shows its own venue).
 * - template "paper": a strategy kind that can only ever trade paper money
 *   (Short (paper)); its Go live is disabled and refused on the server.
 */
export interface StrategySource {
  readonly id: string;
  readonly label: string;
  /** The asset group whose menu section lists it (`asset-groups.ts`). */
  readonly group: AssetGroupId;
  /** Colours the menu item and the page; null = neutral ink. */
  readonly venue: "kraken" | "robinhood" | "kalshi" | null;
  /**
   * - "perps": Kalshi Perps for the source's group (settings, backtest, Go live dialog).
   * - "prediction": the probability-edge strategy family and its venues.
   */
  readonly template: "venue" | "builder" | "paper" | "perps" | "prediction";
  /** House strategy kinds offered on a venue page. */
  readonly kinds: readonly StrategyKind[];
  readonly intro: string;
}

export const STRATEGY_SOURCES: readonly StrategySource[] = [
  {
    id: "kraken",
    label: "Kraken CLI",
    group: "crypto",
    venue: "kraken",
    template: "venue",
    kinds: ["reentry", "pullback"],
    intro:
      "Re-entry strategy and its variants, and Perfect Pullback. They trade Kraken spot through your stored Kraken API key: buy-only, no leverage, every cap checked on every run and again when an order is decided.",
  },
  {
    id: "robinhood",
    label: "Robinhood CLI",
    group: "crypto",
    venue: "robinhood",
    template: "venue",
    kinds: ["reentry"],
    intro:
      "The same Re-entry strategies, wired to Robinhood Crypto through your stored Robinhood API key. Perfect Pullback is not offered here yet: Robinhood publishes no candles and no stop order type for the exits.",
  },
  {
    id: "user-data",
    label: "User data",
    group: "crypto",
    venue: null,
    template: "builder",
    kinds: [],
    intro:
      "Write your own strategy by upload, spreadsheet or plain English. Every row is shown back to you before it is saved, and each strategy shows the venue it will trade on.",
  },
  {
    id: "short",
    label: "Short (paper)",
    group: "crypto",
    venue: null,
    template: "paper",
    kinds: ["short"],
    intro:
      "Sells short in simulation when the price runs above its hourly average or RSI is overbought, priced from Kraken's public quotes. Paper money only: Kraken spot cannot short, and live shorting needs margin or futures, which this app never uses. Go live is not available here.",
  },
  {
    id: "kalshi-perps",
    label: "Kalshi Perps",
    group: "crypto",
    venue: "kalshi",
    template: "perps",
    kinds: [],
    intro:
      "Long and short perpetual futures on Kalshi for BTC, ETH and SOL: EMA crossover and RSI, an ATR stop placed at the venue on every entry, holder-set leverage (1x default, 3x most), a liquidation buffer and a funding check.",
  },
  {
    id: "metals",
    label: "Metals",
    group: "metals",
    venue: "kalshi",
    template: "perps",
    kinds: [],
    intro: "Gold, silver, platinum, palladium, copper and aluminum on Kalshi Perps: trend and mean reversion, long and short.",
  },
  {
    id: "energy",
    label: "Energy",
    group: "energy",
    venue: "kalshi",
    template: "perps",
    kinds: [],
    intro: "WTI oil on Kalshi Perps: trend and mean reversion, long and short.",
  },
  {
    id: "indices",
    label: "Indices",
    group: "indices",
    venue: "kalshi",
    template: "perps",
    kinds: [],
    intro: "US Tech 100 and US Large Cap on Kalshi Perps: trend and mean reversion, long and short.",
  },
  {
    id: "prediction",
    label: "Probability edge",
    group: "prediction",
    venue: null,
    template: "prediction",
    kinds: [],
    intro:
      "Event contracts: buy only when the model's probability beats the price by the minimum edge, with a capped-Kelly stake. The most a contract can lose is what it cost.",
  },
];

export const DEFAULT_STRATEGY_SOURCE = "kraken";

export function strategySourceById(id: string | undefined | null): StrategySource | null {
  return STRATEGY_SOURCES.find((s) => s.id === id) ?? null;
}

/** The page a saved strategy lives on: house strategies on the first venue page offering their kind. */
export function sourceIdForStrategy(s: { readonly source: string; readonly kind: StrategyKind }): string {
  if (s.source !== "house") {
    return STRATEGY_SOURCES.find((x) => x.template === "builder")?.id ?? DEFAULT_STRATEGY_SOURCE;
  }
  return STRATEGY_SOURCES.find((x) => x.template !== "builder" && x.kinds.includes(s.kind))?.id ?? DEFAULT_STRATEGY_SOURCE;
}

/** The menu: one section per asset group, in registry order, each with its sources. */
export function strategyMenuSections(groups: readonly { readonly id: string; readonly label: string }[]): { id: string; label: string; sources: StrategySource[] }[] {
  return groups
    .map((g) => ({ id: g.id, label: g.label, sources: STRATEGY_SOURCES.filter((s) => s.group === g.id) }))
    .filter((g) => g.sources.length > 0);
}

/** Old /strategy?tab= links. */
const LEGACY_TABS: Record<string, string> = { kraken: "kraken", robinhood: "robinhood", user: "user-data" };

/** Where /strategy goes: an old ?tab= link, else the armed strategy's page, else the first source. */
export function strategyRedirectTarget(
  tab: unknown,
  armed: { readonly source: string; readonly kind: StrategyKind } | null,
): string {
  if (typeof tab === "string") {
    const id = LEGACY_TABS[tab] ?? tab;
    if (strategySourceById(id)) return id;
  }
  return armed ? sourceIdForStrategy(armed) : DEFAULT_STRATEGY_SOURCE;
}

/** "Strategy: Kraken CLI" on a source page, "Strategy" elsewhere. */
export function strategyTabLabel(pathname: string): string {
  const m = /^\/strategy\/([^/]+)\/?$/.exec(pathname);
  const src = m?.[1] ? strategySourceById(decodeURIComponent(m[1])) : null;
  return src ? `Strategy: ${src.label}` : "Strategy";
}

export function strategySourcePath(id: string): string {
  return `/strategy/${id}`;
}
