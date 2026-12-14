import { ohlcLastClosedAt, type ScanProvenance } from "@/domain/scan-fact-check";
/**
 * Public Kraken reads for the top-20 scan. No API key and no auth header.
 * One pair that fails is an unavailable row. Calls are paced, and a rate
 * limit backs off before the next try.
 */
import { SCAN_CHECKLIST } from "@/domain/scan-checklist-config";
import {
  evaluateChecklist,
  type ChecklistInput,
  type ScanChecklist,
} from "@/domain/scan-checklist";
import {
  isKrakenRateLimit,
  matchWatchlist,
  parseDepth,
  parseFuturesTickers,
  parseOhlc,
  parseTickerQuote,
  thinnerBookQuoteUsd,
  type AssetPairInfo,
} from "@/domain/kraken-public";
import { windowReturn } from "@/domain/scan-indicators";
import { WATCHLIST, type WatchPair } from "@/domain/scan-watchlist";
import type { Bar } from "@/domain/market-conditions";

const KRAKEN = "https://api.kraken.com/0/public";
const FUTURES = "https://futures.kraken.com/derivatives/api/v3/tickers";

export interface PairReading {
  readonly provenance?: ScanProvenance;
  readonly asset: string;
  readonly altname: string;
  readonly name: string;
  readonly pairKey: string | null;
  readonly unavailable: boolean;
  readonly error: string | null;
  readonly input: ChecklistInput | null;
  readonly checklist: ScanChecklist | null;
  readonly bookQuoteUsd: number | null;
  readonly book: { bids: { price: number; qty: number }[]; asks: { price: number; qty: number }[] } | null;
  readonly futuresState: "recorded" | "na" | "unavailable";
}

export interface CollectResult {
  readonly readings: PairReading[];
  readonly errors: string[];
  readonly offline: string[];
  readonly verification: "read" | "unread";
}

export async function collectScan(
  deps: {
    pairs?: readonly WatchPair[];
    fetchImpl?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
    gapMs?: number;
    /** Called as each pair finishes, so a long paced run can save before the next pair. */
    onReading?: (reading: PairReading) => Promise<void>;
  } = {},
): Promise<CollectResult> {
  const pairs = deps.pairs ?? WATCHLIST;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const now = deps.now ?? Date.now;
  const gapMs = deps.gapMs ?? SCAN_CHECKLIST.pacing.pairGapMs;
  const gate = createGate(gapMs, sleep, now);
  const errors: string[] = [];
  const read = (url: string) => readJson(url, fetchImpl, gate, sleep);

  const assetPairs = await read(`${KRAKEN}/AssetPairs`);
  const verification = assetPairs.json ? "read" : "unread";
  if (assetPairs.error) errors.push(`AssetPairs: ${assetPairs.error}`);
  const resolved = matchWatchlist(
    assetPairs.json
      ? ((assetPairs.json as { result?: Record<string, AssetPairInfo> }).result ?? null)
      : null,
    pairs,
  );
  // Without a successful AssetPairs payload every pair is "missing". Still try the altname.
  const usable =
    verification === "read"
      ? resolved
      : resolved.map((row) => ({ ...row, online: true, reason: null }));
  const offline =
    verification === "read"
      ? usable.filter((row) => !row.online).map((row) => row.reason ?? row.pair.altname)
      : [];

  const ticker = await read(`${KRAKEN}/Ticker?pair=${pairs.map((pair) => pair.altname).join(",")}`);
  const tickerReadAt = new Date(now()).toISOString();
  if (ticker.error) errors.push(`Ticker: ${ticker.error}`);
  const futuresPayload = await read(FUTURES);
  if (futuresPayload.error) errors.push(`Futures: ${futuresPayload.error}`);
  const futuresBySymbol = new Map(
    parseFuturesTickers(futuresPayload.json).map((row) => [row.symbol, row]),
  );
  const futuresUnread = !futuresPayload.json;

  let btcReturn: number | null = null;
  const btcInBatch = pairs.some((pair) => pair.asset === "BTC");
  if (!btcInBatch && pairs.some((pair) => pair.asset !== "BTC")) {
    const btcBars = await readOhlc(read, "XBTUSD", 240);
    btcReturn = btcBars.bars ? windowReturn(btcBars.bars.map((bar) => bar.close)) : null;
    if (btcBars.error) errors.push(`BTC baseline: ${btcBars.error}`);
  }

  const readings: PairReading[] = [];
  const emit = async (reading: PairReading) => {
    readings.push(reading);
    if (deps.onReading) await deps.onReading(reading);
  };
  for (const row of usable) {
    if (verification === "read" && !row.online) {
      await emit(unavailable(row.pair, row.pairKey, row.reason ?? "Not online"));
      continue;
    }
    try {
      const bars4h = await readOhlc(read, row.pair.altname, 240);
      if (!bars4h.bars) {
        await emit(unavailable(row.pair, row.pairKey, bars4h.error ?? "4h candles were not read"));
        errors.push(`${row.pair.altname}: ${bars4h.error ?? "4h candles were not read"}`);
        continue;
      }
      if (row.pair.asset === "BTC") btcReturn = windowReturn(bars4h.bars.map((bar) => bar.close));
      const bars1h = await readOhlc(read, row.pair.altname, 60);
      const bars1d = await readOhlc(read, row.pair.altname, 1440);
      if (bars1h.error) errors.push(`${row.pair.altname} 1h: ${bars1h.error}`);
      if (bars1d.error) errors.push(`${row.pair.altname} 1d: ${bars1d.error}`);
      const quote = parseTickerQuote(ticker.json, row.pairKey, row.pair.altname);
      const futuresState = futuresStateOf(row.pair, futuresBySymbol, futuresUnread);
      const recorded = row.pair.futuresSymbol
        ? futuresBySymbol.get(row.pair.futuresSymbol)
        : undefined;
      const input: ChecklistInput = {
        bars4h: bars4h.bars,
        bars1h: bars1h.bars ?? [],
        bars1d: bars1d.bars ?? [],
        bid: quote?.bid ?? null,
        ask: quote?.ask ?? null,
        isBtc: row.pair.asset === "BTC",
        btcReturn: row.pair.asset === "BTC" ? null : btcReturn,
        futures: recorded
          ? {
              fundingRate: recorded.fundingRate,
              openInterest: recorded.openInterest,
              basisPct: recorded.basisPct,
            }
          : futuresState === "recorded"
            ? "unavailable"
            : futuresState,
      };
      const checklist = evaluateChecklist(input);
      const depth = await read(`${KRAKEN}/Depth?pair=${row.pair.altname}&count=100`);
      const parsedBook = depth.json ? parseDepth(depth.json) : null;
      const bookQuoteUsd =
        checklist.basePassed && parsedBook
          ? thinnerBookQuoteUsd(parsedBook, SCAN_CHECKLIST.deepCheck.depthLevels)
          : null;
      if (depth.error) errors.push(`${row.pair.altname} book: ${depth.error}`);
      await emit({
        asset: row.pair.asset,
        altname: row.pair.altname,
        name: row.pair.name,
        pairKey: row.pairKey,
        unavailable: false,
        error: null,
        input,
        checklist,
        bookQuoteUsd,
        book: parsedBook,
        futuresState,
        provenance: { tickerReadAt, bookReadAt: new Date(now()).toISOString(),
          candleCloses: { "4h": bars4h.closedAt, "1h": bars1h.closedAt, "1d": bars1d.closedAt } },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${row.pair.altname}: ${message}`);
      await emit(unavailable(row.pair, row.pairKey, message));
    }
  }
  return { readings, errors, offline, verification };
}

function futuresStateOf(
  pair: WatchPair,
  bySymbol: Map<string, { symbol: string }>,
  unread: boolean,
): PairReading["futuresState"] {
  if (!pair.futuresSymbol) return "na";
  if (unread) return "unavailable";
  return bySymbol.has(pair.futuresSymbol) ? "recorded" : "unavailable";
}

function unavailable(pair: WatchPair, pairKey: string | null, error: string): PairReading {
  return {
    asset: pair.asset,
    altname: pair.altname,
    name: pair.name,
    pairKey,
    unavailable: true,
    error,
    input: null,
    checklist: null,
    bookQuoteUsd: null,
    book: null,
    futuresState: pair.futuresSymbol ? "unavailable" : "na",
  };
}

async function readOhlc(
  read: (url: string) => Promise<{ json: unknown | null; error: string | null }>,
  pair: string,
  interval: number,
): Promise<{ bars: Bar[] | null; error: string | null; closedAt: string | null }> {
  const response = await read(`${KRAKEN}/OHLC?pair=${pair}&interval=${interval}`);
  if (!response.json) return { bars: null, error: response.error, closedAt: null };
  const parsed = parseOhlc(response.json);
  if ("error" in parsed) return { bars: null, error: parsed.error, closedAt: null };
  return { bars: parsed.bars, error: null, closedAt: ohlcLastClosedAt(response.json, interval) };
}

function createGate(gapMs: number, sleep: (ms: number) => Promise<void>, now: () => number) {
  let nextAt = 0;
  return {
    async pace() {
      const wait = Math.max(0, nextAt - now());
      if (wait > 0) await sleep(wait);
      nextAt = now() + gapMs;
    },
  };
}

async function readJson(
  url: string,
  fetchImpl: typeof fetch,
  gate: { pace: () => Promise<void> },
  sleep: (ms: number) => Promise<void>,
): Promise<{ json: unknown | null; error: string | null }> {
  const attempts = SCAN_CHECKLIST.pacing.rateLimitAttempts;
  let backoff = SCAN_CHECKLIST.pacing.rateLimitBackoffMs;
  let last = "Kraken public data was not read.";
  for (let attempt = 1; attempt <= attempts; attempt++) {
    await gate.pace();
    try {
      const response = await fetchImpl(url);
      const text = await response.text();
      let json: unknown = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      const errors = errorList(json);
      if (isKrakenRateLimit(response.status, errors) && attempt < attempts) {
        last = errors[0] ?? `HTTP ${response.status}`;
        await sleep(backoff);
        backoff *= 2;
        continue;
      }
      if (!response.ok) return { json: null, error: errors[0] ?? `HTTP ${response.status}` };
      if (errors.length) return { json: null, error: errors.join(", ") };
      if (json === null) return { json: null, error: "Response was not JSON." };
      return { json, error: null };
    } catch (error) {
      return { json: null, error: error instanceof Error ? error.message : String(error) };
    }
  }
  return { json: null, error: last };
}

function errorList(json: unknown): string[] {
  if (!json || typeof json !== "object" || !("error" in json)) return [];
  const errors = (json as { error?: unknown }).error;
  return Array.isArray(errors)
    ? errors.map((error) => String(error)).filter((error) => error.length > 0)
    : [];
}
