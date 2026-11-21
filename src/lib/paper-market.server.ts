import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import type { Candle } from "@/domain/indicators";
import type { FlowBar } from "@/domain/order-flow";
import { fillGaps } from "@/domain/order-flow";
import type { BookLevel } from "@/domain/paper-tournament";
import { DEFAULT_MAKER_RATE, DEFAULT_TAKER_RATE } from "@/domain/fees";

/**
 * Market reads for the PAPER TOURNAMENT. Public data only: stored candles and
 * Kraken trade bars, Kraken's public AssetPairs and Depth, Kalshi's public
 * markets and order books, and the cached fee tier row the live desk already
 * keeps. No key, no signing, no order endpoint (guarded by
 * paper-tournament-guard.test.ts).
 */

export type Db = SupabaseClient<Database>;

const KRAKEN = "https://api.kraken.com/0/public";
const KALSHI = "https://api.elections.kalshi.com/trade-api/v2";

export const TOURNAMENT_PAIRS = [
  { pair: "XBT/USDC", kraken: "XBTUSDC", asset: "BTC" },
  { pair: "ETH/USDC", kraken: "ETHUSDC", asset: "ETH" },
  { pair: "SOL/USDC", kraken: "SOLUSDC", asset: "SOL" },
] as const;

export const krakenNameOf = (pair: string) => TOURNAMENT_PAIRS.find((p) => p.pair === pair)?.kraken ?? null;
export const assetOfPair = (pair: string) => TOURNAMENT_PAIRS.find((p) => p.pair === pair)?.asset ?? pair;

/** Stored candles, oldest first, from `fromMs`. */
export async function readCandles(db: Db, pair: string, interval: number, fromMs: number): Promise<Candle[]> {
  const { data, error } = await db.rpc("candle_series", { p_pair: pair, p_interval: interval, p_from: new Date(fromMs).toISOString() });
  if (error) throw new Error(error.message);
  return ((Array.isArray(data) ? data : []) as unknown as (number | string)[][])
    .map((r) => ({ t: Number(r[0]), o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]), v: Number(r[5] ?? 0) }))
    .filter((b) => [b.t, b.o, b.h, b.l, b.c].every(Number.isFinite) && b.c > 0);
}

/** Kraken 1-minute trade bars in [fromMs, toMs), gap-filled (a gap had no trades, so nothing traded through). */
export async function readFlowBars(db: Db, pair: string, fromMs: number, toMs: number): Promise<FlowBar[]> {
  const out: FlowBar[] = [];
  for (let page = 0; page < 10; page++) {
    const { data, error } = await db
      .from("flow_bars")
      .select("open_time,open,high,low,close,buy_notional,sell_notional,buy_volume,sell_volume,trades,large_notional")
      .eq("pair", pair)
      .gte("open_time", new Date(fromMs).toISOString())
      .lt("open_time", new Date(toMs).toISOString())
      .order("open_time")
      .range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    for (const r of data ?? []) {
      out.push({
        t: Date.parse(r.open_time), o: Number(r.open), h: Number(r.high), l: Number(r.low), c: Number(r.close),
        buyNotional: Number(r.buy_notional), sellNotional: Number(r.sell_notional), buyVolume: Number(r.buy_volume), sellVolume: Number(r.sell_volume), trades: Number(r.trades),
        ...(r.large_notional === null ? {} : { largeNotional: Number(r.large_notional) }),
      });
    }
    if (!data || data.length < 1000) break;
  }
  return fillGaps(out);
}

export interface PairRules {
  readonly orderMin: number;
  readonly costMin: number | null;
  readonly tick: number;
}

export async function krakenPairRules(): Promise<Map<string, PairRules>> {
  const res = await fetch(`${KRAKEN}/AssetPairs?pair=${TOURNAMENT_PAIRS.map((p) => p.kraken).join(",")}`);
  const j = (await res.json()) as { error?: string[]; result?: Record<string, { altname: string; ordermin: string; costmin?: string; tick_size?: string; pair_decimals: number }> };
  const out = new Map<string, PairRules>();
  for (const v of Object.values(j.result ?? {})) {
    out.set(v.altname, { orderMin: Number(v.ordermin), costMin: v.costmin ? Number(v.costmin) : null, tick: v.tick_size ? Number(v.tick_size) : 10 ** -v.pair_decimals });
  }
  return out;
}

export interface Book {
  readonly asks: BookLevel[];
  readonly bids: BookLevel[];
  readonly readAt: string;
}

/** Kraken's public order book, best level first on each side. */
export async function krakenDepth(krakenPair: string): Promise<Book | null> {
  try {
    const res = await fetch(`${KRAKEN}/Depth?pair=${krakenPair}&count=100`);
    const j = (await res.json()) as { error?: string[]; result?: Record<string, { asks: [string, string, number][]; bids: [string, string, number][] }> };
    const r = Object.values(j.result ?? {})[0];
    if (!r) return null;
    const lv = (xs: [string, string, number][]) => xs.map(([p, q]) => ({ price: Number(p), qty: Number(q) })).filter((l) => l.price > 0 && l.qty > 0);
    return { asks: lv(r.asks), bids: lv(r.bids), readAt: new Date().toISOString() };
  } catch {
    return null;
  }
}

export interface PaperFees {
  readonly taker: (krakenPair: string) => number;
  readonly maker: (krakenPair: string) => number;
  readonly source: string;
}

/**
 * The holder's real Kraken fee tier from the cache the live desk keeps
 * (TradeVolume). A pair the tier does not list uses the highest listed rate;
 * with no tier at all, the holder's tier used for estimates (0.80% taker / 0.40% maker), labelled.
 */
export async function paperFees(db: Db, userId: string): Promise<PaperFees> {
  const { data } = await db.from("kraken_fee_tiers").select("taker_pct,maker_pct,read_at").eq("user_id", userId).maybeSingle();
  const taker = (data?.taker_pct ?? {}) as Record<string, number>;
  const maker = (data?.maker_pct ?? {}) as Record<string, number>;
  if (!data || Object.keys(taker).length === 0) {
    return { taker: () => DEFAULT_TAKER_RATE, maker: () => DEFAULT_MAKER_RATE, source: "Kraken 0.80% taker / 0.40% maker estimate (no fee tier read for this holder)" };
  }
  const maxT = Math.max(...Object.values(taker)), maxM = Object.keys(maker).length ? Math.max(...Object.values(maker)) : maxT;
  return {
    taker: (p) => (taker[p] ?? maxT) / 100,
    maker: (p) => (maker[p] ?? maxM) / 100,
    source: `holder's Kraken 30-day tier, read ${String(data.read_at).slice(0, 16).replace("T", " ")} UTC`,
  };
}

async function kget(path: string): Promise<Record<string, unknown>> {
  const res = await fetch(`${KALSHI}${path}`, { headers: { accept: "application/json", "user-agent": "tempagency.wtf" } });
  if (res.status === 404) return {};
  if (!res.ok) throw new Error(`Kalshi ${res.status} on ${path.split("?")[0]}`);
  return (await res.json()) as Record<string, unknown>;
}

export interface KalshiOpenMarket {
  readonly ticker: string;
  readonly eventTicker: string;
  readonly strikeType: string;
  readonly floor: number | null;
  readonly cap: number | null;
  readonly closeMs: number;
  readonly title: string;
}

export async function kalshiOpenMarkets(series: string, minCloseMs: number, maxCloseMs: number): Promise<KalshiOpenMarket[]> {
  const r = (await kget(`/markets?series_ticker=${series}&status=open&min_close_ts=${Math.floor(minCloseMs / 1000)}&max_close_ts=${Math.floor(maxCloseMs / 1000)}&limit=1000`)) as { markets?: { ticker: string; event_ticker: string; strike_type: string; floor_strike?: number | null; cap_strike?: number | null; close_time: string; title?: string; yes_sub_title?: string }[] };
  return (r.markets ?? []).map((m) => ({ ticker: m.ticker, eventTicker: m.event_ticker, strikeType: m.strike_type, floor: m.floor_strike ?? null, cap: m.cap_strike ?? null, closeMs: Date.parse(m.close_time), title: `${m.title ?? m.ticker}${m.yes_sub_title ? `: ${m.yes_sub_title}` : ""}` }));
}

export async function kalshiFeeMultiplier(series: string): Promise<number> {
  const r = (await kget(`/series/${series}`)) as { series?: { fee_multiplier?: number } };
  return typeof r.series?.fee_multiplier === "number" ? r.series.fee_multiplier : 1;
}

/** Public order book: YES bids and NO bids, dollars and contracts. */
export async function kalshiOrderbook(ticker: string): Promise<{ yes: [number, number][]; no: [number, number][]; readAt: string } | null> {
  const r = (await kget(`/markets/${ticker}/orderbook?depth=10`)) as { orderbook_fp?: { yes_dollars?: [string, string][] | null; no_dollars?: [string, string][] | null } };
  const ob = r.orderbook_fp;
  if (!ob) return null;
  const lv = (xs: [string, string][] | null | undefined): [number, number][] => (xs ?? []).map(([p, q]) => [Number(p), Number(q)] as [number, number]).filter(([p, q]) => p > 0 && p < 1 && q > 0);
  return { yes: lv(ob.yes_dollars), no: lv(ob.no_dollars), readAt: new Date().toISOString() };
}

/** A market's settlement: "yes", "no", or null while it is not settled. */
export async function kalshiResult(ticker: string): Promise<"yes" | "no" | null> {
  const r = (await kget(`/markets/${ticker}`)) as { market?: { result?: string } };
  const v = r.market?.result;
  return v === "yes" || v === "no" ? v : null;
}
