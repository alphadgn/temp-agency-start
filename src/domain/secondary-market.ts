/**
 * The TEMP collection on the secondary market (OpenSea): pure parsing of the
 * OpenSea API v2 responses and the bucketing behind the public "Collection
 * Performance" chart. No I/O here. Nothing is ever filled in: a value
 * OpenSea did not report stays null and the chart says so.
 */

export const TEMP_CONTRACT = "0xc60283ebe17f6a6d7b49c1df3602f440d98f5d25";
/** OpenSea's chain slug for Robinhood Chain (chain id 4663). */
export const OPENSEA_CHAIN = "robinhood";
/** Collection slug, read from OpenSea's own page for this contract; refreshed from the contract endpoint on every read. */
export const DEFAULT_SLUG = "tempagency";
export const openseaCollectionUrl = (slug: string) => `https://opensea.io/collection/${slug}`;

export const MARKET_RANGES = ["24h", "7d", "30d", "1y", "all"] as const;
export type MarketRange = (typeof MARKET_RANGES)[number];
export const DEFAULT_MARKET_RANGE: MarketRange = "all";

/** Listed counts items, not orders: multiple listings for one TEMP count once. */
export function parseListingPage(raw: unknown): { tokenIds: string[]; next: string | null } {
  if (!raw || typeof raw !== "object") throw new Error("Invalid OpenSea listings response");
  const page = raw as Record<string, unknown>;
  if (!Array.isArray(page["listings"])) throw new Error("Missing OpenSea listings");
  const ids = new Set<string>();
  for (const rawListing of page["listings"]) {
    if (!rawListing || typeof rawListing !== "object") throw new Error("Invalid OpenSea listing");
    const listing = rawListing as Record<string, unknown>;
    if (listing["status"] !== "ACTIVE") continue;
    const asset = listing["asset"] as Record<string, unknown> | undefined;
    if (typeof asset?.["contract"] !== "string" || asset["contract"].toLowerCase() !== TEMP_CONTRACT) continue;
    const id = asset["identifier"];
    if (typeof id !== "string" || !/^\d+$/.test(id)) throw new Error("Missing OpenSea listed item identifier");
    ids.add(id);
  }
  const next = page["next"];
  if (next != null && typeof next !== "string") throw new Error("Invalid OpenSea listing cursor");
  return { tokenIds: [...ids], next: typeof next === "string" && next ? next : null };
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RANGE_MS: Record<MarketRange, number | null> = { "24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY, "1y": 365 * DAY, all: null };

export interface MarketSale {
  readonly soldAtMs: number;
  /** Total paid for the order, in `symbol` units (decimals applied). */
  readonly amount: number;
  readonly symbol: string;
  readonly quantity: number;
  readonly usd: number | null;
  readonly txHash: string;
  readonly tokenId: string;
  readonly orderHash: string;
}

export interface FloorPoint {
  readonly atMs: number;
  readonly price: number;
  readonly symbol: string | null;
  readonly usd: number | null;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** A base-unit integer string to a decimal number, without float loss in the integer part. */
export function fromBaseUnits(quantity: string, decimals: number): number | null {
  if (!/^\d+$/.test(quantity) || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) return null;
  const q = BigInt(quantity);
  const scale = 10n ** BigInt(decimals);
  const whole = q / scale;
  const frac = q % scale;
  return Number(whole) + (decimals === 0 ? 0 : Number(frac) / Number(scale));
}

/** OpenSea timestamps are Unix seconds; a value that already looks like ms is kept. */
const toMs = (t: number) => (t < 1e12 ? t * 1000 : t);

/**
 * One OpenSea `sale` event to a sale, or null when it is not a usable sale
 * (other event types, missing payment, zero price). `usdRate` is the USD
 * price of `symbol` at read time, used only when the caller decided it applies.
 */
export function parseSaleEvent(raw: unknown, usdRate: (symbol: string, soldAtMs: number) => number | null = () => null): MarketSale | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  if (e["event_type"] !== "sale") return null;
  const ts = num(e["event_timestamp"]) ?? num(e["closing_date"]);
  const pay = e["payment"] as Record<string, unknown> | null | undefined;
  const tx = str(e["transaction"]);
  if (ts === null || !pay || !tx) return null;
  const symbol = str(pay["symbol"]);
  const decimals = num(pay["decimals"]);
  const amount = decimals === null ? null : fromBaseUnits(str(pay["quantity"]), decimals);
  if (!symbol || amount === null || amount <= 0) return null;
  const nft = e["nft"] as Record<string, unknown> | null | undefined;
  const soldAtMs = toMs(ts);
  const rate = usdRate(symbol, soldAtMs);
  return {
    soldAtMs,
    amount,
    symbol,
    quantity: Math.max(1, Math.trunc(num(e["quantity"]) ?? 1)),
    usd: rate === null ? null : amount * rate,
    txHash: tx.toLowerCase(),
    tokenId: str(nft?.["identifier"]),
    orderHash: str(e["order_hash"]).toLowerCase(),
  };
}

export function parseFloorPoints(raw: unknown): FloorPoint[] {
  const list = (raw as { floor_prices?: unknown })?.floor_prices;
  if (!Array.isArray(list)) return [];
  const out: FloorPoint[] = [];
  for (const p of list) {
    const r = p as Record<string, unknown>;
    const t = num(r["time"]);
    const price = num(r["token_unit"]);
    if (t === null || price === null || price <= 0) continue;
    out.push({ atMs: toMs(t), price, symbol: str(r["symbol"]) || null, usd: num(r["usd_price"]) });
  }
  return out.sort((a, b) => a.atMs - b.atMs);
}

export interface CollectionStats {
  /** Cheapest current listing; null when OpenSea reports no listing. */
  readonly floorPrice: number | null;
  readonly floorSymbol: string | null;
  readonly numOwners: number | null;
  readonly totalSales: number | null;
  readonly totalVolume: number | null;
  readonly volumeSymbol: string | null;
  readonly intervals: readonly { interval: string; sales: number; volume: number; symbol: string }[];
}

export function parseStats(raw: unknown): CollectionStats | null {
  const r = raw as { total?: Record<string, unknown>; intervals?: unknown };
  if (!r || typeof r !== "object" || !r.total) return null;
  const t = r.total;
  const floor = num(t["floor_price"]);
  const floorSymbol = str(t["floor_price_symbol"]);
  const intervals = Array.isArray(r.intervals)
    ? r.intervals.flatMap((i) => {
        const x = i as Record<string, unknown>;
        const sales = num(x["sales"]);
        const volume = num(x["volume"]);
        return typeof x["interval"] === "string" && sales !== null && volume !== null
          ? [{ interval: x["interval"] as string, sales, volume, symbol: str(x["volume_symbol"]) }]
          : [];
      })
    : [];
  return {
    // OpenSea reports 0 with an empty symbol when nothing is listed: that is "no floor", not a floor of 0.
    floorPrice: floor !== null && floor > 0 && floorSymbol ? floor : null,
    floorSymbol: floorSymbol || null,
    numOwners: num(t["num_owners"]),
    totalSales: num(t["sales"]),
    totalVolume: num(t["volume"]),
    volumeSymbol: str(t["volume_symbol"]) || null,
    intervals,
  };
}

/** OpenSea's window names to ours. Unknown names are ignored, never guessed. */
export function intervalKey(name: string): "24h" | "7d" | "30d" | null {
  if (/^one_?day$/i.test(name) || name === "1d") return "24h";
  if (/^seven_?days?$/i.test(name) || name === "7d") return "7d";
  if (/^thirty_?days?$/i.test(name) || name === "30d") return "30d";
  return null;
}

/**
 * Whether a token's current USD price may value a sale. Stablecoins (symbol
 * starting with USD and priced within 2% of $1) always; anything else only
 * for sales in the last hour, so an old sale is never valued at today's rate.
 */
export function rateApplies(symbol: string, usdPrice: number, soldAtMs: number, nowMs: number): boolean {
  if (!(usdPrice > 0)) return false;
  if (/^USD/i.test(symbol) && Math.abs(usdPrice - 1) <= 0.02) return true;
  return nowMs - soldAtMs <= HOUR;
}

export interface MarketWindow {
  readonly startMs: number;
  readonly endMs: number;
  readonly bucketMs: number;
}

export function marketWindow(range: MarketRange, nowMs: number, earliestMs: number | null): MarketWindow {
  const span = RANGE_MS[range];
  const startMs = span === null ? Math.min(earliestMs ?? nowMs - 30 * DAY, nowMs - DAY) : nowMs - span;
  const total = nowMs - startMs;
  const bucketMs =
    range === "24h" ? HOUR : range === "7d" ? 6 * HOUR : range === "30d" ? DAY : range === "1y" ? 7 * DAY : total <= 2 * DAY ? HOUR : total <= 120 * DAY ? DAY : 7 * DAY;
  return { startMs, endMs: nowMs, bucketMs };
}

export interface MarketBucket {
  readonly startMs: number;
  readonly endMs: number;
  readonly sales: number;
  /** Volume in the chart currency; sales in other currencies are counted in `sales` only. */
  readonly volume: number;
  readonly volumeUsd: number | null;
  readonly avgPrice: number | null;
  /** Last known floor at the end of the bucket; null before the first floor point. */
  readonly floor: number | null;
}

/** The currency most sales were paid in, else the one OpenSea reports volume in. */
export function chartSymbol(sales: readonly MarketSale[], fallback: string | null): string | null {
  const count = new Map<string, number>();
  for (const s of sales) count.set(s.symbol, (count.get(s.symbol) ?? 0) + 1);
  let best: string | null = null;
  let n = 0;
  for (const [k, v] of count) if (v > n) [best, n] = [k, v];
  return best ?? fallback;
}

export function bucketMarket(
  sales: readonly MarketSale[],
  floors: readonly FloorPoint[],
  win: MarketWindow,
  symbol: string | null,
): MarketBucket[] {
  const out: MarketBucket[] = [];
  const sortedFloors = [...floors].filter((f) => symbol === null || f.symbol === null || f.symbol === symbol).sort((a, b) => a.atMs - b.atMs);
  let fi = 0;
  let floor: number | null = null;
  while (fi < sortedFloors.length && sortedFloors[fi]!.atMs < win.startMs) floor = sortedFloors[fi++]!.price;
  const first = Math.floor(win.startMs / win.bucketMs) * win.bucketMs;
  for (let s = first; s < win.endMs; s += win.bucketMs) {
    const e = s + win.bucketMs;
    const inB = sales.filter((x) => x.soldAtMs >= s && x.soldAtMs < e && x.soldAtMs >= win.startMs);
    const same = inB.filter((x) => symbol !== null && x.symbol === symbol);
    const volume = same.reduce((a, x) => a + x.amount, 0);
    const items = same.reduce((a, x) => a + x.quantity, 0);
    const usdKnown = inB.every((x) => x.usd !== null);
    while (fi < sortedFloors.length && sortedFloors[fi]!.atMs < e) floor = sortedFloors[fi++]!.price;
    out.push({
      startMs: s,
      endMs: e,
      sales: inB.length,
      volume,
      volumeUsd: inB.length === 0 ? 0 : usdKnown ? inB.reduce((a, x) => a + (x.usd ?? 0), 0) : null,
      avgPrice: items > 0 ? volume / items : null,
      floor,
    });
  }
  return out;
}

export interface Headline {
  readonly floor: number | null;
  readonly floorSymbol: string | null;
  readonly floorUsd: number | null;
  readonly volume: Record<"24h" | "7d" | "30d" | "all", { amount: number; symbol: string | null } | null>;
  readonly totalSales: number | null;
  readonly uniqueHolders: number | null;
  readonly listedCount: number | null;
}

/**
 * Headline numbers from the latest OpenSea stats, falling back to the
 * stored sales only for a window OpenSea did not report.
 */
export function headline(
  stats: CollectionStats | null,
  floorUsd: number | null,
  listedCount: number | null,
  sales: readonly MarketSale[],
  nowMs: number,
): Headline {
  const fromSales = (spanMs: number | null) => {
    const sym = chartSymbol(sales, stats?.volumeSymbol ?? null);
    const inWin = sales.filter((s) => s.symbol === sym && (spanMs === null || s.soldAtMs >= nowMs - spanMs));
    return { amount: inWin.reduce((a, s) => a + s.amount, 0), symbol: sym };
  };
  const vol = (k: "24h" | "7d" | "30d", span: number) => {
    const i = stats?.intervals.find((x) => intervalKey(x.interval) === k);
    if (i) return { amount: i.volume, symbol: i.symbol || null };
    return stats === null && sales.length === 0 ? null : fromSales(span);
  };
  return {
    floor: stats?.floorPrice ?? null,
    floorSymbol: stats?.floorPrice != null ? stats.floorSymbol : null,
    floorUsd: stats?.floorPrice != null ? floorUsd : null,
    volume: {
      "24h": vol("24h", DAY),
      "7d": vol("7d", 7 * DAY),
      "30d": vol("30d", 30 * DAY),
      all: stats?.totalVolume != null ? { amount: stats.totalVolume, symbol: stats.volumeSymbol } : sales.length ? fromSales(null) : null,
    },
    totalSales: stats?.totalSales ?? (sales.length ? sales.length : null),
    uniqueHolders: stats?.numOwners ?? null,
    listedCount,
  };
}
