/**
 * Parsers for Kraken's public market payloads. No network, no key.
 * Response keys are not altnames: XBTUSD comes back as XXBTZUSD.
 */
import type { Bar } from "@/domain/market-conditions";
import { WATCHLIST, type WatchPair } from "@/domain/scan-watchlist";

export interface AssetPairInfo {
  readonly altname?: string;
  readonly wsname?: string;
  readonly status?: string;
}

export interface ResolvedPair {
  readonly pair: WatchPair;
  readonly pairKey: string | null;
  readonly online: boolean;
  readonly reason: string | null;
}

export function matchWatchlist(
  result: Record<string, AssetPairInfo> | null | undefined,
  pairs: readonly WatchPair[] = WATCHLIST,
): ResolvedPair[] {
  const byAlt = new Map<string, { key: string; status: string }>();
  for (const [key, row] of Object.entries(result ?? {})) {
    const alt = row?.altname;
    if (!alt || byAlt.has(alt)) continue;
    byAlt.set(alt, { key, status: row.status ?? "unknown" });
  }
  return pairs.map((pair) => {
    const found = byAlt.get(pair.altname);
    if (!found)
      return {
        pair,
        pairKey: null,
        online: false,
        reason: `${pair.altname} is not in Kraken AssetPairs`,
      };
    if (found.status !== "online")
      return {
        pair,
        pairKey: found.key,
        online: false,
        reason: `${pair.altname} status is ${found.status}`,
      };
    return { pair, pairKey: found.key, online: true, reason: null };
  });
}

export function isKrakenRateLimit(status: number, errors: readonly string[]): boolean {
  if (status === 429 || status === 503) return true;
  return errors.some((error) => /too many requests|rate limit|ebusy|eservice:busy/i.test(error));
}

/** Closed candles only. The last row is the candle that is still forming. */
export function parseOhlc(
  payload: unknown,
): { bars: Bar[] } | { error: string; rateLimited: boolean } {
  const body = asRecord(payload);
  const errors = errorList(body);
  if (errors.length)
    return { error: errors.join(", "), rateLimited: isKrakenRateLimit(200, errors) };
  const result = asRecord(body?.["result"]);
  const key = Object.keys(result ?? {}).find((name) => name !== "last");
  const rows = key && Array.isArray(result?.[key]) ? (result[key] as unknown[]) : [];
  const bars = rows
    .slice(0, -1)
    .map(parseBar)
    .filter((bar): bar is Bar => bar !== null);
  return { bars };
}

function parseBar(row: unknown): Bar | null {
  if (!Array.isArray(row) || row.length < 7) return null;
  const high = Number(row[2]);
  const low = Number(row[3]);
  const close = Number(row[4]);
  const volume = Number(row[6]);
  if (
    ![high, low, close, volume].every(Number.isFinite) ||
    low <= 0 ||
    high < low ||
    close < low ||
    close > high ||
    volume < 0
  )
    return null;
  return { high, low, close, volume };
}

export interface Quote {
  readonly bid: number;
  readonly ask: number;
}

/** Ticker `a` is the ask array and `b` is the bid array. The price is the first element. */
export function parseTickerQuote(
  payload: unknown,
  pairKey: string | null,
  altname: string,
): Quote | null {
  const body = asRecord(payload);
  if (errorList(body).length) return null;
  const result = asRecord(body?.["result"]);
  if (!result) return null;
  const direct = asRecord((pairKey ? result[pairKey] : undefined) ?? result[altname]);
  if (direct) return quoteOf(direct);
  const keys = Object.keys(result);
  if (keys.length !== 1) return null;
  const only = asRecord(result[keys[0]!]);
  return only ? quoteOf(only) : null;
}

function quoteOf(row: Record<string, unknown>): Quote | null {
  const askRaw = row["a"];
  const bidRaw = row["b"];
  const ask = Number(Array.isArray(askRaw) ? askRaw[0] : NaN);
  const bid = Number(Array.isArray(bidRaw) ? bidRaw[0] : NaN);
  if (!(bid > 0) || !(ask > 0) || ask < bid) return null;
  return { bid, ask };
}

export interface BookSide {
  readonly price: number;
  readonly qty: number;
}

export function parseDepth(payload: unknown): { bids: BookSide[]; asks: BookSide[] } | null {
  const body = asRecord(payload);
  if (errorList(body).length) return null;
  const result = asRecord(body?.["result"]);
  const row = asRecord(Object.values(result ?? {})[0]);
  if (!row) return null;
  const side = (value: unknown): BookSide[] =>
    (Array.isArray(value) ? value : [])
      .map((level) => {
        if (!Array.isArray(level)) return null;
        const price = Number(level[0]);
        const qty = Number(level[1]);
        return price > 0 && qty > 0 ? { price, qty } : null;
      })
      .filter((level): level is BookSide => level !== null);
  return { bids: side(row["bids"]), asks: side(row["asks"]) };
}

/** Quote USD on the thinner of the two sides, using the first `levels` prices. */
export function thinnerBookQuoteUsd(
  book: { bids: readonly BookSide[]; asks: readonly BookSide[] },
  levels: number,
): number | null {
  const notional = (levelsRows: readonly BookSide[]) =>
    levelsRows.slice(0, levels).reduce((sum, level) => sum + level.price * level.qty, 0);
  if (!book.bids.length || !book.asks.length) return null;
  return Math.min(notional(book.bids), notional(book.asks));
}

export interface FuturesQuote {
  readonly symbol: string;
  readonly fundingRate: number | null;
  readonly openInterest: number | null;
  readonly basisPct: number | null;
}

/** `relativeFundingRate` is the comparable rate. Basis is mark versus index. */
export function parseFuturesTickers(payload: unknown): FuturesQuote[] {
  const body = asRecord(payload);
  const tickers = body?.["tickers"];
  const rows = Array.isArray(tickers) ? tickers : [];
  return rows.flatMap((row) => {
    const ticker = asRecord(row);
    const symbolRaw = ticker?.["symbol"];
    const symbol = typeof symbolRaw === "string" ? symbolRaw : "";
    if (!symbol || !ticker) return [];
    const mark = numberOrNull(ticker["markPrice"]);
    const index = numberOrNull(ticker["indexPrice"]);
    const basisPct =
      mark !== null && index !== null && index > 0 ? ((mark - index) / index) * 100 : null;
    return [
      {
        symbol,
        fundingRate: numberOrNull(ticker["relativeFundingRate"]),
        openInterest: numberOrNull(ticker["openInterest"]),
        basisPct,
      },
    ];
  });
}

function numberOrNull(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function errorList(body: Record<string, unknown> | null): string[] {
  const errors = body?.["error"];
  return Array.isArray(errors)
    ? errors.map((error) => String(error)).filter((error) => error.length > 0)
    : [];
}
