import {
  kalshiEventRules,
  kalshiPerpRules,
  krakenSpotRules,
  robinhoodSpotRules,
  unavailableRules,
  type RulesVenue,
  type VenueRules,
} from "@/domain/venue-rules";
import { EVENT_SERIES } from "@/domain/kalshi-event-edge";
import { PERPS_MAX_LEVERAGE } from "@/domain/kalshi-perps";

/**
 * Reads venue trade rules from the venues themselves. Public data (Kraken
 * AssetPairs, Kalshi series and markets) is cached for five minutes per
 * server instance; Robinhood needs the holder's own key and is read fresh.
 * Nothing is invented: a venue that cannot be read gives an "unavailable"
 * row with the reason.
 */

const TTL_MS = 5 * 60_000;
const cache = new Map<string, { at: number; value: VenueRules[] }>();

async function cached(key: string, read: () => Promise<VenueRules[]>): Promise<VenueRules[]> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = await read();
  if (value.some((r) => r.available)) cache.set(key, { at: Date.now(), value });
  return value;
}

/** The spot pairs the strategies trade. */
export const KRAKEN_RULE_PAIRS = ["XBT/USD", "XBT/USDC", "ETH/USD", "ETH/USDC", "SOL/USD", "SOL/USDC"] as const;
export const ROBINHOOD_RULE_SYMBOLS = ["BTC-USD", "ETH-USD", "SOL-USD"] as const;

export async function krakenRules(): Promise<VenueRules[]> {
  return cached("kraken", async () => {
    try {
      const { assetPairs } = await import("@/lib/kraken.server");
      const pairs = await assetPairs();
      const at = Date.now();
      return KRAKEN_RULE_PAIRS.map((id) => {
        const spec = pairs.get(id);
        return spec ? krakenSpotRules(spec, at) : unavailableRules("kraken", "spot", id, "Kraken AssetPairs does not list this pair as online", "Kraken AssetPairs (public)");
      });
    } catch (e) {
      const why = `Kraken AssetPairs could not be read: ${e instanceof Error ? e.message : "no answer"}`;
      return KRAKEN_RULE_PAIRS.map((id) => unavailableRules("kraken", "spot", id, why, "Kraken AssetPairs (public)"));
    }
  });
}

async function kalshiJson(path: string): Promise<Record<string, unknown> | null> {
  const res = await fetch(`https://api.elections.kalshi.com/trade-api/v2${path}`, { headers: { accept: "application/json" } });
  if (!res.ok) return null;
  return (await res.json()) as Record<string, unknown>;
}

/**
 * Kalshi series per Strategy-menu category, read live: crypto uses the
 * daily threshold series the Event Edge trades; metals, energy and indices
 * are discovered from Kalshi's own tags (daily series first).
 */
const KALSHI_CATEGORY_TAGS: readonly { group: string; tags: readonly string[]; categories: readonly string[] }[] = [
  { group: "metals", tags: ["Gold", "Silver"], categories: ["Commodities", "Financials"] },
  { group: "energy", tags: ["Oil & Gas"], categories: ["Commodities"] },
  { group: "indices", tags: ["Indices"], categories: ["Financials"] },
];
const FREQ_RANK: Record<string, number> = { daily: 0, hourly: 1, weekly: 2, monthly: 3 };

type KalshiSeries = { ticker: string; title?: string; category?: string; fee_type?: string; fee_multiplier?: number; frequency?: string };

async function seriesRule(s: KalshiSeries, group: string): Promise<VenueRules> {
  try {
    const m = await kalshiJson(`/markets?series_ticker=${encodeURIComponent(s.ticker)}&status=open&limit=1`);
    const market = ((m?.["markets"] as unknown[] | undefined)?.[0] ?? null) as { price_ranges?: { step?: string }[] } | null;
    const step = market?.price_ranges?.[0]?.step ? Number(market.price_ranges[0].step) : null;
    return kalshiEventRules({
      series: s.ticker,
      title: s.title ?? null,
      category: `${group} · Kalshi ${s.category ?? "?"}`,
      feeType: typeof s.fee_type === "string" ? s.fee_type : null,
      feeMultiplier: typeof s.fee_multiplier === "number" ? s.fee_multiplier : null,
      priceStep: step !== null && step > 0 ? step : null,
      readAtMs: Date.now(),
    });
  } catch (e) {
    return unavailableRules("kalshi", "event_contract", s.ticker, `Kalshi could not be read: ${e instanceof Error ? e.message : "no answer"}`, "Kalshi series (public)");
  }
}

export async function kalshiRules(): Promise<VenueRules[]> {
  const crypto = await cached("kalshi-events", async () =>
    Promise.all(
      EVENT_SERIES.map(async ({ series }) => {
        try {
          const s = await kalshiJson(`/series/${series}`);
          const info = (s?.["series"] ?? null) as KalshiSeries | null;
          if (!info) return unavailableRules("kalshi", "event_contract", series, "Kalshi did not return this series", "Kalshi series (public)");
          return seriesRule({ ...info, ticker: series }, "crypto");
        } catch (e) {
          return unavailableRules("kalshi", "event_contract", series, `Kalshi could not be read: ${e instanceof Error ? e.message : "no answer"}`, "Kalshi series (public)");
        }
      }),
    ),
  );
  const others = await cached("kalshi-categories", async () => {
    const out: VenueRules[] = [];
    for (const c of KALSHI_CATEGORY_TAGS) {
      try {
        const seen = new Map<string, KalshiSeries>();
        for (const tag of c.tags) {
          const r = await kalshiJson(`/series?tags=${encodeURIComponent(tag)}&limit=200`);
          for (const s of ((r?.["series"] as KalshiSeries[] | undefined) ?? [])) if (c.categories.includes(s.category ?? "")) seen.set(s.ticker, s);
        }
        const pick = [...seen.values()]
          .filter((s) => (s.frequency ?? "") in FREQ_RANK)
          .sort((a, b) => (FREQ_RANK[a.frequency ?? ""] ?? 9) - (FREQ_RANK[b.frequency ?? ""] ?? 9))
          .slice(0, 3);
        if (pick.length === 0) out.push(unavailableRules("kalshi", "event_contract", c.group, `Kalshi lists no daily, hourly, weekly or monthly ${c.group} series under tags ${c.tags.join(", ")}`, "Kalshi series (public)"));
        for (const s of pick) out.push(await seriesRule(s, c.group));
      } catch (e) {
        out.push(unavailableRules("kalshi", "event_contract", c.group, `Kalshi could not be read: ${e instanceof Error ? e.message : "no answer"}`, "Kalshi series (public)"));
      }
    }
    return out;
  });
  return [...crypto, ...others, kalshiPerpRules("BTC perp", PERPS_MAX_LEVERAGE), kalshiPerpRules("ETH perp", PERPS_MAX_LEVERAGE)];
}

export async function robinhoodRules(userId: string): Promise<VenueRules[]> {
  const none = (why: string) => ROBINHOOD_RULE_SYMBOLS.map((s) => unavailableRules("robinhood", "spot", s, why, "Robinhood Crypto trading pairs (your key)"));
  try {
    const { loadRobinhood } = await import("@/lib/robinhood-credentials.server");
    const stored = await loadRobinhood(userId);
    if (!stored?.key) return none("not available, not connected");
    const { getTradingPairs } = await import("@/lib/robinhood-api.server");
    const pairs = await getTradingPairs(stored.key, [...ROBINHOOD_RULE_SYMBOLS]);
    const at = Date.now();
    return ROBINHOOD_RULE_SYMBOLS.map((s) => {
      const p = pairs.find((x) => x.symbol === s);
      return p ? robinhoodSpotRules(p, at) : unavailableRules("robinhood", "spot", s, "Robinhood did not list this pair", "Robinhood Crypto trading pairs (your key)");
    });
  } catch (e) {
    return none(`not available: Robinhood could not be read (${e instanceof Error ? e.message : "no answer"})`);
  }
}

/** Kraken rows with the holder's own fee tier (TradeVolume) in place of AssetPairs' first tier. */
async function krakenRulesForHolder(userId: string): Promise<VenueRules[]> {
  const { krakenFeeTier } = await import("@/lib/fee-tier.server");
  const tier = await krakenFeeTier(userId).catch(() => null);
  if (!tier) return krakenRules();
  try {
    const { assetPairs } = await import("@/lib/kraken.server");
    const { withHolderFees } = await import("@/domain/fee-tier");
    const pairs = await assetPairs();
    const at = Date.now();
    return KRAKEN_RULE_PAIRS.map((id) => {
      const spec = pairs.get(id);
      return spec ? krakenSpotRules(withHolderFees(spec, tier), at) : unavailableRules("kraken", "spot", id, "Kraken AssetPairs does not list this pair as online", "Kraken AssetPairs (public)");
    });
  } catch {
    return krakenRules();
  }
}

export async function venueRulesFor(userId: string, venue: RulesVenue | null): Promise<VenueRules[]> {
  const want = (v: RulesVenue) => venue === null || venue === v;
  const [k, r, s] = await Promise.all([
    want("kraken") ? krakenRulesForHolder(userId) : Promise.resolve([]),
    want("robinhood") ? robinhoodRules(userId) : Promise.resolve([]),
    want("kalshi") ? kalshiRules() : Promise.resolve([]),
  ]);
  return [...k, ...r, ...s];
}
