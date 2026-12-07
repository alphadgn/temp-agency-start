/**
 * Free public reads for the Think Tank suite, cached for one scan window.
 * The optional Coinglass key is read from the environment and never returned,
 * logged, or put in an error string.
 */
import { cmeGaps, parseYahooDaily, type CmeGap, type SessionCandle } from "@/domain/cme-gaps";
import { clustersFromCoinglass, coinglassClusters, type ClusterRead } from "@/domain/liquidation-clusters";
import { parseCotRows, type CotPrint } from "@/domain/cot-positioning";

const CME_URL = "https://query1.finance.yahoo.com/v8/finance/chart/BTC=F?interval=1d&range=5y";
const COT_URL =
  "https://publicreporting.cftc.gov/resource/gpe5-46if.json?$where=cftc_contract_market_code%20in%20(%27133741%27,%27146021%27)&$limit=800&$order=report_date_as_yyyy_mm_dd%20DESC";
const COINGLASS_URL = "https://open-api.coinglass.com/public/v2/liquidation_map?symbol=BTC";
const CACHE_MS = 10 * 60 * 1000;

export interface PublicSuite {
  readonly gaps: CmeGap[];
  readonly candles: SessionCandle[];
  readonly cot: { BTC: CotPrint[]; ETH: CotPrint[] };
  readonly coinglass: ClusterRead | null;
}

let cache: { at: number; value: PublicSuite } | null = null;

function coinglassKey(): string | null {
  const key = process.env["COINGLASS_API_KEY"];
  return typeof key === "string" && key.trim() ? key.trim() : null;
}

async function readJson(url: string, fetchImpl: typeof fetch, headers?: Record<string, string>): Promise<unknown | null> {
  try {
    const response = headers
      ? await fetchImpl(url, { headers, signal: AbortSignal.timeout(8000) })
      : await fetchImpl(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

export async function loadPublicSuite(fetchImpl: typeof fetch = fetch): Promise<PublicSuite> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const glassKey = coinglassKey();
  const [cmePayload, cotPayload, glassPayload] = await Promise.all([
    readJson(CME_URL, fetchImpl),
    readJson(COT_URL, fetchImpl),
    glassKey ? readJson(COINGLASS_URL, fetchImpl, { coinglassSecret: glassKey }) : Promise.resolve(null),
  ]);
  const candles = parseYahooDaily(cmePayload) ?? [];
  const glass = glassPayload ? coinglassClusters(glassPayload) : null;
  const value: PublicSuite = {
    candles,
    gaps: cmeGaps(candles),
    cot: parseCotRows(cotPayload),
    coinglass: glass,
  };
  if (candles.length || value.cot.BTC.length || value.cot.ETH.length || glass) {
    cache = { at: Date.now(), value };
  }
  return value;
}

/** Exposed so a bad Coinglass payload falls back without throwing. */
export function coinglassOrNull(payload: unknown): ClusterRead | null {
  return clustersFromCoinglass(payload) ? coinglassClusters(payload) : null;
}
