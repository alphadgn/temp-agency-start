import type { StrategyKind } from "@/domain/pullback";
import { ASSET_GROUPS, type AssetGroup } from "@/domain/asset-groups";
import type { RuleVenue } from "@/domain/strategy";

export type AssetGroupId = AssetGroup["id"];

/**
 * The Strategy registry: venues x categories x strategies. The Strategy tab's
 * two menu levels, every /strategy/$venue/$category page, the /strategy
 * redirects and the Help Desk links are all generated from these lists.
 * A pair (venue, category) is available when at least one strategy names it;
 * the others still get a page that says which venue offers that category.
 * Add a venue, a category (in `asset-groups.ts`) or a strategy here, never a
 * new route or menu item. Pure.
 */

/** First menu level. `colour` picks the venue colour; null = neutral ink. */
export interface StrategyVenue {
  readonly id: string;
  readonly label: string;
  /** The exchange's name in sentences ("not on Kraken yet"). */
  readonly name: string;
  readonly colour: "kraken" | "robinhood" | "kalshi" | null;
}

export const STRATEGY_VENUES: readonly StrategyVenue[] = [
  { id: "kraken", label: "Kraken CLI", name: "Kraken", colour: "kraken" },
  { id: "robinhood", label: "Robinhood CLI", name: "Robinhood", colour: "robinhood" },
  { id: "kalshi", label: "Kalshi CLI", name: "Kalshi", colour: "kalshi" },
  { id: "user-data", label: "User data", name: "User data", colour: null },
];

/** Second menu level: the asset groups, in their registry order. */
export interface StrategyCategory {
  readonly id: AssetGroupId;
  readonly label: string;
}

export const STRATEGY_CATEGORIES: readonly StrategyCategory[] = ASSET_GROUPS.map((g) => ({ id: g.id, label: g.label }));

/** What the User data builder accepts on a category page. */
export interface BuilderScope {
  /** Assets a row may name here; rows naming others are refused with a reason. */
  readonly assets: readonly string[];
  /** Values the venue column may take here; null = left blank. */
  readonly venues: readonly (RuleVenue | null)[];
  /** One sentence shown above the upload. */
  readonly note: string;
}

/**
 * One strategy (a section on its venue/category page).
 * - template "venue": the house strategies of `kinds`, wired to the venue.
 * - template "builder": the upload / spreadsheet / plain-English builder.
 * - template "paper": a kind that only ever trades paper (Short); Go live refused.
 * - template "perps": Kalshi Perps for the category's markets.
 * - template "prediction": the probability-edge strategy family.
 * - template "hedge": The Hedge Point (Full or Order Flow Only); paper only off Kraken.
 */
export interface StrategySource {
  readonly id: string;
  readonly label: string;
  /** The venue (first menu level) whose page shows it. */
  readonly venueId: string;
  /** The category (second menu level). */
  readonly group: AssetGroupId;
  /** Colours the section; null = neutral ink. */
  readonly venue: "kraken" | "robinhood" | "kalshi" | null;
  readonly template: "venue" | "builder" | "paper" | "perps" | "prediction" | "hedge";
  readonly kinds: readonly StrategyKind[];
  readonly intro: string;
  /** In-page anchor (e.g. #short). */
  readonly anchor?: string;
  readonly builder?: BuilderScope;
  /** Shown as chips on the card. */
  readonly tags?: readonly string[];
  /** The Hedge Point listing: which variant and venue a strategy saved here carries. */
  readonly hedge?: { readonly variant: "full" | "flow"; readonly venue: "kraken" | "kalshi" };
}

const HEDGE_TAGS = ["Order Flow", "Dealer Positioning", "Reversal", "Breakout"] as const;
const HEDGE_INTRO = {
  full: "Reversals at estimated dealer-gamma levels when dealer gamma is positive, breakout-then-retest when it is negative, confirmed by measured aggressor order flow on completed 1-minute bars. Dealer positioning is an estimate from Deribit options (BTC and ETH only).",
  flow: "The same reversal and breakout-retest entries using the prior UTC-day high and low and the prior 20-bar high and low as levels, confirmed by measured aggressor order flow. Selected on its own: The Hedge Point never falls back to it.",
} as const;

const CRYPTO_ASSETS = ["BTC", "ETH", "SOL"] as const;

const BUILDER_SCOPE: Record<AssetGroupId, BuilderScope> = {
  crypto: {
    assets: CRYPTO_ASSETS,
    venues: ["kraken", "robinhood", "paper", null],
    note: "venue is kraken, robinhood or paper; left out, the market picked on My Desk is used.",
  },
  prediction: {
    assets: CRYPTO_ASSETS,
    venues: [null],
    note: "Leave venue blank: probability-edge rules run on the prediction market picked on My Desk (Polymarket). Kraken, Robinhood and paper are spot venues and are refused here.",
  },
  metals: { assets: [], venues: [], note: "No venue the builder can trade on offers Metals yet, so every row is refused here. Kalshi Perps for Metals is on Kalshi CLI." },
  energy: { assets: [], venues: [], note: "No venue the builder can trade on offers Energy yet, so every row is refused here. Kalshi Perps for Energy is on Kalshi CLI." },
  indices: { assets: [], venues: [], note: "No venue the builder can trade on offers Indices yet, so every row is refused here. Kalshi Perps for Indices is on Kalshi CLI." },
};

const PERPS_INTRO: Record<"crypto" | "metals" | "energy" | "indices", string> = {
  crypto:
    "Long and short perpetual futures on Kalshi for BTC, ETH and SOL: EMA crossover and RSI, an ATR stop placed at the venue on every entry, holder-set leverage (1x default, 5x most), a liquidation buffer and a funding check. Live orders stay blocked until isolated margin exists.",
  metals: "Gold, silver, platinum, palladium, copper and aluminum on Kalshi Perps: trend and mean reversion, long and short.",
  energy: "WTI oil on Kalshi Perps: trend and mean reversion, long and short.",
  indices: "US Tech 100 and US Large Cap on Kalshi Perps: trend and mean reversion, long and short.",
};

export const STRATEGY_SOURCES: readonly StrategySource[] = [
  {
    id: "kraken",
    label: "Re-entry and Perfect Pullback",
    venueId: "kraken",
    group: "crypto",
    venue: "kraken",
    template: "venue",
    kinds: ["reentry", "pullback"],
    intro:
      "Re-entry strategy and its variants, and Perfect Pullback. They trade Kraken spot through your stored Kraken API key: buy-only, no leverage, every cap checked on every run and again when an order is decided.",
  },
  {
    id: "short",
    label: "Short (paper)",
    venueId: "kraken",
    group: "crypto",
    venue: null,
    template: "paper",
    kinds: ["short"],
    anchor: "short",
    intro:
      "Sells short in simulation when the price runs above its hourly average or RSI is overbought, priced from Kraken's public quotes. Paper money only: Kraken spot cannot short, and live shorting needs margin or futures, which this app never uses. Go live is not available here.",
  },
  {
    id: "the-hedge-point",
    label: "The Hedge Point",
    venueId: "kraken",
    group: "crypto",
    venue: "kraken",
    template: "hedge",
    kinds: ["hedge_point"],
    anchor: "the-hedge-point",
    tags: HEDGE_TAGS,
    hedge: { variant: "full", venue: "kraken" },
    intro: `${HEDGE_INTRO.full} Kraken spot: long only. Paper until you press Go live.`,
  },
  {
    id: "the-hedge-point-flow",
    label: "The Hedge Point — Order Flow Only",
    venueId: "kraken",
    group: "crypto",
    venue: "kraken",
    template: "hedge",
    kinds: ["hedge_point"],
    anchor: "the-hedge-point-flow",
    tags: HEDGE_TAGS.filter((t) => t !== "Dealer Positioning"),
    hedge: { variant: "flow", venue: "kraken" },
    intro: `${HEDGE_INTRO.flow} Kraken spot: long only. Paper until you press Go live.`,
  },
  {
    id: "robinhood",
    label: "Re-entry",
    venueId: "robinhood",
    group: "crypto",
    venue: "robinhood",
    template: "venue",
    kinds: ["reentry"],
    intro:
      "The same Re-entry strategies, wired to Robinhood Crypto through your stored Robinhood API key. Perfect Pullback is not offered here yet: Robinhood publishes no candles and no stop order type for the exits.",
  },
  ...(["crypto", "metals", "energy", "indices"] as const).map(
    (g): StrategySource => ({
      id: `kalshi-perps-${g}`,
      label: "Kalshi Perps",
      venueId: "kalshi",
      group: g,
      venue: "kalshi",
      template: "perps",
      kinds: [],
      intro: PERPS_INTRO[g],
    }),
  ),
  ...(["full", "flow"] as const).map(
    (variant): StrategySource => ({
      id: variant === "full" ? "the-hedge-point-kalshi" : "the-hedge-point-flow-kalshi",
      label: variant === "full" ? "The Hedge Point (paper)" : "The Hedge Point — Order Flow Only (paper)",
      venueId: "kalshi",
      group: "crypto",
      venue: "kalshi",
      template: "hedge",
      kinds: [],
      anchor: variant === "full" ? "the-hedge-point" : "the-hedge-point-flow",
      tags: variant === "full" ? HEDGE_TAGS : HEDGE_TAGS.filter((t) => t !== "Dealer Positioning"),
      hedge: { variant, venue: "kalshi" },
      intro: `${HEDGE_INTRO[variant]} Paper only, for future Kalshi perps, priced from Kraken public data. Shorts only after the Kalshi acknowledgments.`,
    }),
  ),
  {
    id: "kalshi-prediction",
    label: "Probability edge",
    venueId: "kalshi",
    group: "prediction",
    venue: "kalshi",
    template: "prediction",
    kinds: [],
    intro:
      "Event contracts: buy only when the model's probability beats the price by the minimum edge, with a capped-Kelly stake. The most a contract can lose is what it cost.",
  },
  ...STRATEGY_CATEGORIES.map(
    (c): StrategySource => ({
      id: `user-data-${c.id}`,
      label: "Your own strategies",
      venueId: "user-data",
      group: c.id,
      venue: null,
      template: "builder",
      kinds: [],
      intro:
        "Write your own strategy by upload, spreadsheet or plain English. Every row is shown back to you before it is saved, and each strategy shows the venue it will trade on.",
      builder: BUILDER_SCOPE[c.id],
    }),
  ),
];

export interface StrategyPage {
  readonly venue: string;
  readonly category: string;
  readonly hash?: string;
}

export const DEFAULT_STRATEGY_PAGE: StrategyPage = { venue: "kraken", category: "crypto" };

export function strategyVenueById(id: string | undefined | null): StrategyVenue | null {
  return STRATEGY_VENUES.find((v) => v.id === id) ?? null;
}

export function strategyCategoryById(id: string | undefined | null): StrategyCategory | null {
  return STRATEGY_CATEGORIES.find((c) => c.id === id) ?? null;
}

/** The strategies on one page, in registry order. Empty = the venue does not offer the category. */
export function strategiesFor(venueId: string, categoryId: string): StrategySource[] {
  return STRATEGY_SOURCES.filter((s) => s.venueId === venueId && s.group === categoryId);
}

/** Whether a venue offers a category: anything there can be armed only if this is true. */
export function pairAvailable(venueId: string, categoryId: string): boolean {
  return strategiesFor(venueId, categoryId).length > 0;
}

/** Venues (other than the builder) that offer a category: linked from a "not on X yet" page. */
export function venuesOffering(categoryId: string): StrategyVenue[] {
  return STRATEGY_VENUES.filter((v) => v.colour !== null && pairAvailable(v.id, categoryId));
}

export interface MenuCategory {
  readonly id: string;
  readonly label: string;
  readonly available: boolean;
  /** "not on Kraken yet" when unavailable. */
  readonly note: string | null;
}

export interface MenuVenue {
  readonly id: string;
  readonly label: string;
  readonly colour: StrategyVenue["colour"];
  readonly categories: readonly MenuCategory[];
}

/** Both menu levels: every venue lists every category, each marked available or not. */
export function strategyMenu(): MenuVenue[] {
  return STRATEGY_VENUES.map((v) => ({
    id: v.id,
    label: v.label,
    colour: v.colour,
    categories: STRATEGY_CATEGORIES.map((c) => {
      const available = pairAvailable(v.id, c.id);
      return { id: c.id, label: c.label, available, note: available ? null : `not on ${v.name} yet` };
    }),
  }));
}

/** Every page path the registry generates. */
export function strategyPagePaths(): string[] {
  return STRATEGY_VENUES.flatMap((v) => STRATEGY_CATEGORIES.map((c) => strategyPagePath({ venue: v.id, category: c.id })));
}

export function strategyPagePath(p: StrategyPage): string {
  return `/strategy/${p.venue}/${p.category}`;
}

/** The page a saved strategy lives on: house strategies on the first page offering their kind. */
export function pageForStrategy(s: { readonly source: string; readonly kind: StrategyKind; readonly hedge?: { readonly variant: string; readonly venue: string } | null }): StrategyPage {
  if (s.kind === "hedge_point") {
    const h = STRATEGY_SOURCES.find((x) => x.hedge && x.hedge.variant === (s.hedge?.variant ?? "full") && x.hedge.venue === (s.hedge?.venue ?? "kraken"));
    if (h) return { venue: h.venueId, category: h.group, ...(h.anchor ? { hash: h.anchor } : {}) };
  }
  const hit =
    s.source !== "house"
      ? STRATEGY_SOURCES.find((x) => x.template === "builder" && x.group === "crypto")
      : STRATEGY_SOURCES.find((x) => x.template !== "builder" && x.kinds.includes(s.kind));
  if (!hit) return DEFAULT_STRATEGY_PAGE;
  return { venue: hit.venueId, category: hit.group, ...(hit.anchor ? { hash: hit.anchor } : {}) };
}

/**
 * Old one-segment links (/strategy/kraken, /strategy/short, /strategy/metals …)
 * and old ?tab= values, mapped to their new page. Null = no such page.
 */
export function legacyStrategyPage(id: string): StrategyPage | null {
  if (id === "user") return { venue: "user-data", category: "crypto" };
  if (id === "kalshi-perps") return { venue: "kalshi", category: "crypto" };
  const venue = strategyVenueById(id);
  if (venue) {
    const first = STRATEGY_CATEGORIES.find((c) => pairAvailable(venue.id, c.id)) ?? STRATEGY_CATEGORIES[0]!;
    return { venue: venue.id, category: first.id };
  }
  const source = STRATEGY_SOURCES.find((s) => s.id === id || s.anchor === id);
  if (source) return { venue: source.venueId, category: source.group, ...(source.anchor ? { hash: source.anchor } : {}) };
  // An old group page (/strategy/metals) goes to the first venue offering that group.
  if (strategyCategoryById(id)) {
    const offering = venuesOffering(id)[0];
    if (offering) return { venue: offering.id, category: id };
  }
  return null;
}

/** Where /strategy goes: an old ?tab= link, else the armed strategy's page, else Kraken CLI · Crypto. */
export function strategyRedirectTarget(
  tab: unknown,
  armed: { readonly source: string; readonly kind: StrategyKind } | null,
): StrategyPage {
  if (typeof tab === "string") {
    const legacy = legacyStrategyPage(tab);
    if (legacy) return legacy;
  }
  return armed ? pageForStrategy(armed) : DEFAULT_STRATEGY_PAGE;
}

/** "Strategy: Kalshi CLI · Metals" on a page, "Strategy" elsewhere. */
export function strategyTabLabel(pathname: string): string {
  const m = /^\/strategy\/([^/]+)\/([^/]+)\/?$/.exec(pathname);
  if (!m) return "Strategy";
  const v = strategyVenueById(decodeURIComponent(m[1]!));
  const c = strategyCategoryById(decodeURIComponent(m[2]!));
  return v && c ? `Strategy: ${v.label} · ${c.label}` : "Strategy";
}

/** The venue and category ids of a page path, for marking the menu. */
export function strategyPageOf(pathname: string): { venue: string; category: string } | null {
  const m = /^\/strategy\/([^/]+)\/([^/]+)\/?$/.exec(pathname);
  return m ? { venue: decodeURIComponent(m[1]!), category: decodeURIComponent(m[2]!) } : null;
}

/** Splits builder rows into those this category page accepts and those it refuses, with a reason each. */
export function scopeBuilderRules<R extends { readonly asset: string; readonly venue: RuleVenue | null }>(
  rules: readonly R[],
  scope: BuilderScope,
  categoryLabel: string,
): { rules: R[]; refused: { line: number; raw: string; reason: string }[] } {
  const kept: R[] = [];
  const refused: { line: number; raw: string; reason: string }[] = [];
  rules.forEach((r, i) => {
    const raw = `rule ${i + 1}: ${r.asset}${r.venue ? `, venue ${r.venue}` : ""}`;
    if (!scope.assets.includes(r.asset)) {
      refused.push({ line: i + 1, raw, reason: `${r.asset} is not a ${categoryLabel} market` });
    } else if (!scope.venues.includes(r.venue)) {
      refused.push({ line: i + 1, raw, reason: r.venue ? `venue ${r.venue} does not trade ${categoryLabel}` : `${categoryLabel} rules need a venue column` });
    } else {
      kept.push(r);
    }
  });
  return { rules: kept, refused };
}
