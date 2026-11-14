import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
  DEFAULT_MARKET_RANGE,
  DEFAULT_SLUG,
  MARKET_RANGES,
  bucketMarket,
  chartSymbol,
  headline,
  marketWindow,
  openseaCollectionUrl,
  type CollectionStats,
  type Headline,
  type MarketBucket,
  type MarketRange,
  type MarketSale,
} from "@/domain/secondary-market";

/**
 * The public home chart: the TEMP collection on the secondary market
 * (OpenSea). Public market data only: floor, sale prices, volume, counts.
 * No buyer, seller, wallet, holder or trading result ever leaves the server.
 * The tables are server-only; this function reads them with the service role.
 */

export interface CollectionMarket {
  /** OPENSEA_API_KEY is set on the server. */
  readonly configured: boolean;
  /** At least one OpenSea read has been stored. */
  readonly hasData: boolean;
  readonly slug: string;
  readonly openseaUrl: string;
  /** The currency prices and volume are drawn in, as OpenSea reports it. */
  readonly symbol: string | null;
  readonly headline: Headline;
  readonly buckets: readonly MarketBucket[];
  readonly startMs: number;
  readonly endMs: number;
  readonly bucketMs: number;
  /** Sales stored for this range in a different currency: counted, not in price lines. */
  readonly otherCurrencySales: number;
  /** OpenSea says the collection has never sold, and no sale is stored. */
  readonly noSales: boolean;
  readonly lastReadAt: number | null;
  readonly range: MarketRange;
}

const cache = new Map<MarketRange, { at: number; value: CollectionMarket }>();
const TTL_MS = 60_000;

export const collectionMarket = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ range: z.enum(MARKET_RANGES).default(DEFAULT_MARKET_RANGE) }).parse(d ?? {}))
  .handler(async ({ data: input }): Promise<CollectionMarket> => {
    const now = Date.now();
    const hit = cache.get(input.range);
    if (hit && now - hit.at < TTL_MS) return hit.value;

    const configured = Boolean(process.env["OPENSEA_API_KEY"]);
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { fetchAllPages } = await import("@/lib/paged");

    const { data: snap } = await db
      .from("collection_market_snapshots")
      .select("slug,taken_at,floor_price,floor_symbol,floor_usd,num_owners,total_sales,total_volume,volume_symbol,intervals,listed_count,opensea_url")
      .order("taken_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const slug = snap?.slug ?? DEFAULT_SLUG;
    const { readCollectionListedCount } = await import("@/lib/opensea.server");
    const listedCount = await readCollectionListedCount(slug);

    const saleRows = await fetchAllPages((from, to) =>
      db.from("collection_market_sales").select("sold_at,price_amount,price_symbol,quantity,usd_value").eq("slug", slug).order("sold_at", { ascending: true }).range(from, to),
    );
    const sales: MarketSale[] = saleRows.map((r) => ({
      soldAtMs: Date.parse(r.sold_at),
      amount: Number(r.price_amount),
      symbol: r.price_symbol,
      quantity: r.quantity,
      usd: r.usd_value === null ? null : Number(r.usd_value),
      txHash: "",
      tokenId: "",
      orderHash: "",
    }));

    const stats: CollectionStats | null = snap
      ? {
          floorPrice: snap.floor_price === null ? null : Number(snap.floor_price),
          floorSymbol: snap.floor_symbol,
          numOwners: snap.num_owners,
          totalSales: snap.total_sales,
          totalVolume: snap.total_volume === null ? null : Number(snap.total_volume),
          volumeSymbol: snap.volume_symbol,
          intervals: Array.isArray(snap.intervals) ? (snap.intervals as unknown as CollectionStats["intervals"]) : [],
        }
      : null;

    const { data: firstFloor } = await db.from("collection_floor_points").select("at").eq("slug", slug).order("at", { ascending: true }).limit(1).maybeSingle();
    const earliest = Math.min(sales[0]?.soldAtMs ?? Infinity, firstFloor ? Date.parse(firstFloor.at) : Infinity);
    const win = marketWindow(input.range, now, Number.isFinite(earliest) ? earliest : null);

    // The floor carried into the range comes from the last point before it.
    const { data: before } = await db.from("collection_floor_points").select("at,price,symbol,usd").eq("slug", slug).lt("at", new Date(win.startMs).toISOString()).order("at", { ascending: false }).limit(1).maybeSingle();
    const floorRows = await fetchAllPages((from, to) =>
      db.from("collection_floor_points").select("at,price,symbol,usd").eq("slug", slug).gte("at", new Date(win.startMs).toISOString()).order("at", { ascending: true }).range(from, to),
    );
    const floors = [...(before ? [before] : []), ...floorRows].map((f) => ({
      atMs: Date.parse(f.at),
      price: Number(f.price),
      symbol: f.symbol,
      usd: f.usd === null ? null : Number(f.usd),
    }));

    const symbol = chartSymbol(sales, stats?.floorSymbol ?? stats?.volumeSymbol ?? null);
    const inRange = sales.filter((s) => s.soldAtMs >= win.startMs);
    const value: CollectionMarket = {
      configured,
      hasData: snap !== null,
      slug,
      openseaUrl: snap?.opensea_url ?? openseaCollectionUrl(slug),
      symbol,
      headline: headline(stats, snap?.floor_usd == null ? null : Number(snap.floor_usd), listedCount, sales, now),
      buckets: bucketMarket(inRange, floors, win, symbol),
      startMs: win.startMs,
      endMs: win.endMs,
      bucketMs: win.bucketMs,
      otherCurrencySales: inRange.filter((s) => s.symbol !== symbol).length,
      noSales: snap !== null && (snap.total_sales ?? 0) === 0 && sales.length === 0,
      lastReadAt: snap ? Date.parse(snap.taken_at) : null,
      range: input.range,
    };
    cache.set(input.range, { at: now, value });
    return value;
  });
