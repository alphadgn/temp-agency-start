import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  DEFAULT_SLUG,
  OPENSEA_CHAIN,
  TEMP_CONTRACT,
  openseaCollectionUrl,
  parseFloorPoints,
  parseSaleEvent,
  parseStats,
  parseListingPage,
  rateApplies,
  type MarketSale,
} from "@/domain/secondary-market";

/**
 * The only reader of OpenSea API v2 (server secret OPENSEA_API_KEY). Called
 * from the 5-minute desk run, at most every 10 minutes; stores snapshots, floor points and
 * sales so history keeps building past what the API returns. Endpoints used,
 * all documented at docs.opensea.io:
 *   GET /api/v2/chain/{chain}/contract/{address}      slug from the contract
 *   GET /api/v2/collections/{slug}                    page URL, pricing currencies
 *   GET /api/v2/collections/{slug}/stats              floor, owners, sales, volume
 *   GET /api/v2/collections/{slug}/floor_prices       floor history
 *   GET /api/v2/events/collection/{slug}?event_type=sale
 */

const BASE = "https://api.opensea.io";
const MIN_GAP_MS = 9 * 60_000;
const NEW_PAGES = 10;
const BACKFILL_PAGES = 10;
const BACKFILL_DONE_KEY = "opensea_sales_backfill_done";

const listingCache = new Map<string, { at: number; count: number | null }>();
const listingReads = new Map<string, Promise<number | null>>();

/** Read-only supplement: stats omit Listed. Cache and deduplicate complete listing reads. */
export async function readCollectionListedCount(slug: string): Promise<number | null> {
  if (!openseaConfigured()) return null;
  const cached = listingCache.get(slug);
  if (cached && Date.now() - cached.at < (cached.count === null ? 60_000 : 10 * 60_000)) return cached.count;
  const pending = listingReads.get(slug);
  if (pending) return pending;
  const read = (async () => {
    let count: number | null = null;
    try {
      const ids = new Set<string>();
      const cursors = new Set<string>();
      let next: string | undefined;
      for (let page = 0; page < 30; page++) {
        const result = parseListingPage(await get(`/api/v2/listings/collection/${encodeURIComponent(slug)}/all`, { limit: 100, next }));
        for (const id of result.tokenIds) ids.add(id);
        if (!result.next) { count = ids.size; break; }
        if (cursors.has(result.next)) throw new Error("Repeated OpenSea listing cursor");
        cursors.add(result.next);
        next = result.next;
      }
      // A bounded or failed read is unknown, never a partial count or zero.
    } catch {
      console.error("[opensea] Listed count unavailable");
    }
    listingCache.set(slug, { at: Date.now(), count });
    return count;
  })();
  listingReads.set(slug, read);
  try { return await read; } finally { listingReads.delete(slug); }
}

type Db = SupabaseClient<Database>;

class RateLimited extends Error {}

export function openseaConfigured(): boolean {
  return Boolean(process.env["OPENSEA_API_KEY"]);
}

async function get(path: string, params: Record<string, string | number | undefined> = {}): Promise<unknown> {
  const key = process.env["OPENSEA_API_KEY"];
  if (!key) throw new Error("OPENSEA_API_KEY is not set");
  const url = new URL(path, BASE);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));
  const res = await fetch(url, { headers: { accept: "application/json", "x-api-key": key }, signal: AbortSignal.timeout(15_000) });
  if (res.status === 429) throw new RateLimited(`rate limited until ${res.headers.get("x-ratelimit-reset") ?? "unknown"}`);
  if (!res.ok) throw new Error(`OpenSea ${url.pathname} answered ${res.status}`);
  return res.json();
}

export interface RefreshResult {
  readonly configured: boolean;
  readonly skipped?: "recent";
  readonly slug?: string;
  readonly newSales?: number;
  readonly floorPoints?: number;
  readonly error?: string;
}

export async function refreshCollectionMarket(db: Db, nowMs: number): Promise<RefreshResult> {
  if (!openseaConfigured()) return { configured: false };

  const { data: last } = await db.from("collection_market_snapshots").select("taken_at,slug").order("taken_at", { ascending: false }).limit(1).maybeSingle();
  if (last && nowMs - Date.parse(last.taken_at) < MIN_GAP_MS) return { configured: true, skipped: "recent" };

  let slug = last?.slug ?? DEFAULT_SLUG;
  let newSales = 0;
  let floorPoints = 0;
  try {
    const contract = (await get(`/api/v2/chain/${OPENSEA_CHAIN}/contract/${TEMP_CONTRACT}`)) as { collection?: unknown };
    if (typeof contract.collection === "string" && contract.collection) slug = contract.collection;

    const coll = (await get(`/api/v2/collections/${slug}`)) as {
      opensea_url?: unknown;
      pricing_currencies?: Record<string, { symbol?: unknown; usd_price?: unknown } | null>;
    };
    const rates = new Map<string, number>();
    for (const c of Object.values(coll.pricing_currencies ?? {})) {
      const p = Number(c?.usd_price);
      if (typeof c?.symbol === "string" && Number.isFinite(p) && p > 0) rates.set(c.symbol, p);
    }
    const rateFor = (symbol: string, soldAtMs: number) => {
      const p = rates.get(symbol);
      return p !== undefined && rateApplies(symbol, p, soldAtMs, nowMs) ? p : null;
    };

    const stats = parseStats(await get(`/api/v2/collections/${slug}/stats`));
    const floorRate = stats?.floorSymbol ? rates.get(stats.floorSymbol) ?? null : null;
    const floorUsd = stats?.floorPrice != null && floorRate !== null ? stats.floorPrice * floorRate : null;

    // Floor history: the whole history once, then the last day each run.
    const { count: haveFloors } = await db.from("collection_floor_points").select("at", { count: "exact", head: true }).eq("slug", slug);
    const floors = parseFloorPoints(await get(`/api/v2/collections/${slug}/floor_prices`, { timeframe: (haveFloors ?? 0) > 0 ? "one_day" : "all_time" }));
    const floorRows = floors.map((f) => ({ slug, at: new Date(f.atMs).toISOString(), price: f.price, symbol: f.symbol, usd: f.usd, source: "opensea_floor_history" }));
    if (stats?.floorPrice != null) {
      floorRows.push({ slug, at: new Date(nowMs).toISOString(), price: stats.floorPrice, symbol: stats.floorSymbol, usd: floorUsd, source: "opensea_stats" });
    }
    if (floorRows.length) {
      const { error } = await db.from("collection_floor_points").upsert(floorRows, { onConflict: "slug,at", ignoreDuplicates: true });
      if (error) throw new Error(`floor points not stored: ${error.code}`);
      floorPoints = floorRows.length;
    }

    // Sales: newer than the newest stored (5 minutes of overlap; duplicates are ignored),
    // then older pages until OpenSea has none left, a few pages per run.
    const newest = await edgeSale(db, slug, false);
    const after = newest === null ? undefined : Math.floor(newest / 1000) - 300;
    const fresh = await pullSales(db, slug, { after }, NEW_PAGES, rateFor);
    newSales += fresh.stored;
    const { data: done } = await db.from("service_config").select("value").eq("key", BACKFILL_DONE_KEY).maybeSingle();
    let backfilled = done?.value === slug || (newest === null && fresh.exhausted);
    if (!backfilled) {
      const oldest = await edgeSale(db, slug, true);
      if (oldest !== null) {
        const older = await pullSales(db, slug, { before: Math.floor(oldest / 1000) }, BACKFILL_PAGES, rateFor);
        newSales += older.stored;
        backfilled = older.exhausted;
      }
    }
    if (backfilled && done?.value !== slug) {
      await db.from("service_config").upsert({ key: BACKFILL_DONE_KEY, value: slug }, { onConflict: "key" });
    }

    const { error: snapErr } = await db.from("collection_market_snapshots").insert({
      slug,
      taken_at: new Date(nowMs).toISOString(),
      floor_price: stats?.floorPrice ?? null,
      floor_symbol: stats?.floorSymbol ?? null,
      floor_usd: floorUsd,
      num_owners: stats?.numOwners ?? null,
      total_sales: stats?.totalSales ?? null,
      total_volume: stats?.totalVolume ?? null,
      volume_symbol: stats?.volumeSymbol ?? null,
      intervals: (stats?.intervals ?? []) as never,
      listed_count: await readCollectionListedCount(slug),
      opensea_url: typeof coll.opensea_url === "string" ? coll.opensea_url : openseaCollectionUrl(slug),
    });
    if (snapErr) throw new Error(`snapshot not stored: ${snapErr.code}`);
    return { configured: true, slug, newSales, floorPoints };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[opensea]", msg);
    return { configured: true, slug, newSales, floorPoints, error: e instanceof RateLimited ? `OpenSea ${msg}` : msg };
  }
}

type RateFor = (symbol: string, soldAtMs: number) => number | null;

async function storeSales(db: Db, slug: string, events: unknown[], rateFor: RateFor): Promise<number> {
  const sales = events.map((e) => parseSaleEvent(e, rateFor)).filter((s): s is MarketSale => s !== null);
  if (!sales.length) return 0;
  const rows = sales.map((s) => ({
    slug,
    chain: OPENSEA_CHAIN,
    tx_hash: s.txHash,
    token_id: s.tokenId,
    order_hash: s.orderHash,
    sold_at: new Date(s.soldAtMs).toISOString(),
    quantity: s.quantity,
    price_amount: s.amount,
    price_symbol: s.symbol,
    usd_value: s.usd,
  }));
  const { error } = await db.from("collection_market_sales").upsert(rows, { onConflict: "slug,tx_hash,token_id,order_hash", ignoreDuplicates: true });
  if (error) throw new Error(`sales not stored: ${error.code}`);
  return rows.length;
}

async function edgeSale(db: Db, slug: string, oldest: boolean): Promise<number | null> {
  const { data } = await db.from("collection_market_sales").select("sold_at").eq("slug", slug).order("sold_at", { ascending: oldest }).limit(1).maybeSingle();
  return data ? Date.parse(data.sold_at) : null;
}

async function pullSales(
  db: Db,
  slug: string,
  range: { after?: number | undefined; before?: number | undefined },
  maxPages: number,
  rateFor: RateFor,
): Promise<{ stored: number; exhausted: boolean }> {
  let next: string | undefined;
  let stored = 0;
  for (let page = 0; page < maxPages; page++) {
    const res = (await get(`/api/v2/events/collection/${slug}`, { event_type: "sale", limit: 200, after: range.after, before: range.before, next })) as {
      asset_events?: unknown[];
      next?: string | null;
    };
    stored += await storeSales(db, slug, res.asset_events ?? [], rateFor);
    if (!res.next) return { stored, exhausted: true };
    next = res.next;
  }
  return { stored, exhausted: false };
}
