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

export async function kalshiRules(): Promise<VenueRules[]> {
  const events = await cached("kalshi-events", async () =>
    Promise.all(
      EVENT_SERIES.map(async ({ series }) => {
        try {
          const [s, m] = await Promise.all([kalshiJson(`/series/${series}`), kalshiJson(`/markets?series_ticker=${series}&status=open&limit=1`)]);
          const info = (s?.["series"] ?? null) as { fee_type?: string; fee_multiplier?: number } | null;
          if (!info) return unavailableRules("kalshi", "event_contract", series, "Kalshi did not return this series", "Kalshi series (public)");
          const market = ((m?.["markets"] as unknown[] | undefined)?.[0] ?? null) as { price_ranges?: { step?: string }[] } | null;
          const step = market?.price_ranges?.[0]?.step ? Number(market.price_ranges[0].step) : null;
          return kalshiEventRules({
            series,
            feeType: typeof info.fee_type === "string" ? info.fee_type : null,
            feeMultiplier: typeof info.fee_multiplier === "number" ? info.fee_multiplier : null,
            priceStep: step !== null && step > 0 ? step : null,
            readAtMs: Date.now(),
          });
        } catch (e) {
          return unavailableRules("kalshi", "event_contract", series, `Kalshi could not be read: ${e instanceof Error ? e.message : "no answer"}`, "Kalshi series (public)");
        }
      }),
    ),
  );
  return [...events, kalshiPerpRules("BTC perp", PERPS_MAX_LEVERAGE), kalshiPerpRules("ETH perp", PERPS_MAX_LEVERAGE)];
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

export async function venueRulesFor(userId: string, venue: RulesVenue | null): Promise<VenueRules[]> {
  const want = (v: RulesVenue) => venue === null || venue === v;
  const [k, r, s] = await Promise.all([
    want("kraken") ? krakenRules() : Promise.resolve([]),
    want("robinhood") ? robinhoodRules(userId) : Promise.resolve([]),
    want("kalshi") ? kalshiRules() : Promise.resolve([]),
  ]);
  return [...k, ...r, ...s];
}
