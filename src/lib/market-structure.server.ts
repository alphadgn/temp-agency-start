/**
 * Public reads for the Think Tank structure summary. Kraken depth is cached
 * per pair for the scan. CME and CFTC are cached for the process. Nothing
 * here places, approves or cancels an order, and a missing feed stays empty.
 */

import { parseYahooDailyCandles, cmeGapsFromCandles, type CmeGap } from "@/domain/cme-gaps";
import { parseCftcRows, type CotObservation } from "@/domain/cot-positioning";
import type { BookLevel, DepthSnapshot } from "@/domain/book-structure";
import { bidAskSpreadPct } from "@/domain/book-structure";
import { parseCoinglassHeatmap, type LiquidationProjection } from "@/domain/liquidation-clusters";

const CME_URL = "https://query1.finance.yahoo.com/v8/finance/chart/BTC=F?interval=1d&range=5y";
const CFTC_URL = "https://publicreporting.cftc.gov/resource/gpe5-46if.json?$limit=8000&$order=report_date_as_yyyy_mm_dd DESC";

const memory = new Map<string, { at: number; value: unknown }>();

async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = memory.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  const value = await load();
  memory.set(key, { at: Date.now(), value });
  return value;
}

async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url, { headers: { accept: "application/json", "user-agent": "tempagency.wtf" } });
  if (!response.ok) throw new Error(`${new URL(url).host} ${response.status}`);
  return response.json();
}

type Row = Record<string, unknown>;
type Filter = {
  select(columns: string): Filter;
  eq(column: string, value: unknown): Filter;
  order(column: string, options: { ascending: boolean }): Filter;
  limit(count: number): Promise<{ data: Row[] | null; error: { message: string } | null }>;
  insert(values: unknown): Promise<{ error: { message: string } | null }>;
  upsert(values: unknown, options: { onConflict: string }): Promise<{ error: { message: string } | null }>;
  delete(): Filter;
  lt(column: string, value: string): Promise<{ error: { message: string } | null }>;
};

async function table(name: string): Promise<Filter> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return (supabaseAdmin as unknown as { from(table: string): Filter }).from(name);
}

function levels(value: unknown): BookLevel[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((level) => {
      if (!level || typeof level !== "object") return null;
      const row = level as { price?: unknown; qty?: unknown };
      const price = Number(row.price);
      const qty = Number(row.qty);
      return price > 0 && qty > 0 ? { price, qty } : null;
    })
    .filter((level): level is BookLevel => level !== null);
}

export async function loadCmeGaps(): Promise<CmeGap[]> {
  return cached("cme-gaps", 60 * 60_000, async () => {
    try {
      const payload = await getJson(CME_URL);
      const candles = parseYahooDailyCandles(payload) ?? [];
      const gaps = cmeGapsFromCandles(candles);
      await storeGaps(gaps).catch(() => undefined);
      return gaps;
    } catch {
      return loadStoredGaps();
    }
  });
}

async function storeGaps(gaps: readonly CmeGap[]): Promise<void> {
  if (gaps.length === 0) return;
  const db = await table("cme_btc_gaps");
  const { error } = await db.upsert(
    gaps.map((gap) => ({
      open_date: gap.openDate,
      low: gap.low,
      high: gap.high,
      far: gap.far,
      status: gap.status,
      filled_at: gap.filledAt,
      updated_at: new Date().toISOString(),
    })),
    { onConflict: "open_date" },
  );
  if (error) throw new Error(error.message);
}

async function loadStoredGaps(): Promise<CmeGap[]> {
  try {
    const db = await table("cme_btc_gaps");
    const { data, error } = await db.select("open_date,low,high,far,status,filled_at").order("open_date", { ascending: true }).limit(200);
    if (error || !data) return [];
    return data.map((row) => ({
      openDate: String(row["open_date"]).slice(0, 10),
      low: Number(row["low"]),
      high: Number(row["high"]),
      far: Number(row["far"]),
      status: row["status"] === "filled" || row["status"] === "partially_filled" ? row["status"] : "unfilled",
      filledAt: row["filled_at"] ? String(row["filled_at"]).slice(0, 10) : null,
    }));
  } catch {
    return [];
  }
}

export async function loadCotRows(): Promise<CotObservation[]> {
  return cached("cot-rows", 6 * 60 * 60_000, async () => {
    try {
      const payload = await getJson(CFTC_URL);
      const rows = Array.isArray(payload) ? payload.filter((row): row is Record<string, unknown> => !!row && typeof row === "object") : [];
      const parsed = parseCftcRows(rows);
      if (parsed.length > 0) await storeCot(parsed).catch(() => undefined);
      return parsed.length > 0 ? parsed : loadStoredCot();
    } catch {
      return loadStoredCot();
    }
  });
}

async function storeCot(rows: readonly CotObservation[]): Promise<void> {
  const db = await table("cot_readings");
  const latest = new Map<string, CotObservation>();
  for (const row of rows) latest.set(`${row.market}:${row.reportDate}`, row);
  const { error } = await db.upsert(
    [...latest.values()].map((row) => ({ market: row.market, report_date: row.reportDate, net: row.net, observed_at: new Date().toISOString() })),
    { onConflict: "market,report_date" },
  );
  if (error) throw new Error(error.message);
}

async function loadStoredCot(): Promise<CotObservation[]> {
  try {
    const db = await table("cot_readings");
    const { data, error } = await db.select("market,report_date,net").order("report_date", { ascending: true }).limit(500);
    if (error || !data) return [];
    return data
      .map((row) => ({
        market: row["market"] === "ETH" ? "ETH" as const : row["market"] === "BTC" ? "BTC" as const : null,
        reportDate: String(row["report_date"]).slice(0, 10),
        net: Number(row["net"]),
      }))
      .filter((row): row is CotObservation => row.market !== null && Number.isFinite(row.net));
  } catch {
    return [];
  }
}

export async function loadDepthSnapshots(pair: string): Promise<DepthSnapshot[]> {
  try {
    const db = await table("depth_snapshots");
    const { data, error } = await db.select("observed_at,bids,asks").eq("pair", pair).order("observed_at", { ascending: false }).limit(8);
    if (error || !data) return [];
    return data
      .map((row) => ({ at: Date.parse(String(row["observed_at"])), bids: levels(row["bids"]), asks: levels(row["asks"]) }))
      .filter((row) => Number.isFinite(row.at))
      .reverse();
  } catch {
    return [];
  }
}

export async function loadSpreadHistory(pair: string): Promise<number[]> {
  try {
    const db = await table("spread_samples");
    const { data, error } = await db.select("spread_pct").eq("pair", pair).order("observed_at", { ascending: false }).limit(200);
    if (error || !data) return [];
    return data.map((row) => Number(row["spread_pct"])).filter((value) => Number.isFinite(value) && value >= 0);
  } catch {
    return [];
  }
}

/** One depth snapshot and one spread sample. Old rows are trimmed. Failures are ignored. */
export async function recordPairBook(pair: string, bids: readonly BookLevel[], asks: readonly BookLevel[], bid: number | null, ask: number | null): Promise<void> {
  const now = new Date().toISOString();
  try {
    const depth = await table("depth_snapshots");
    const saved = await depth.insert({ pair, observed_at: now, bids: bids.slice(0, 100), asks: asks.slice(0, 100) });
    if (!saved.error) {
      const cutoff = new Date(Date.now() - 48 * 60 * 60_000).toISOString();
      await depth.delete().eq("pair", pair).lt("observed_at", cutoff);
    }
  } catch {
    /* the scan still publishes without the snapshot */
  }
  const spread = bidAskSpreadPct(bid, ask);
  if (spread === null) return;
  try {
    const samples = await table("spread_samples");
    await samples.insert({ pair, observed_at: now, spread_pct: spread });
  } catch {
    /* spread history starts on the next successful write */
  }
}

/**
 * Optional owner secret. The key is never logged, returned or put in an error.
 * A missing key or a foreign payload returns null so the projection remains.
 */
export async function readCoinglassHeatmap(asset: string): Promise<LiquidationProjection | null> {
  const key = process.env["COINGLASS_API_KEY"];
  if (!key || (asset !== "BTC" && asset !== "ETH" && asset !== "XBT")) return null;
  const symbol = asset === "XBT" ? "BTC" : asset;
  try {
    const response = await fetch(`https://open-api-v4.coinglass.com/api/futures/liquidation/aggregated-heatmap/model1?symbol=${symbol}&range=24h`, {
      headers: { accept: "application/json", "CG-API-KEY": key },
    });
    if (!response.ok) return null;
    return parseCoinglassHeatmap(await response.json());
  } catch {
    return null;
  }
}

export interface SharedStructure {
  readonly gaps: CmeGap[];
  readonly cot: CotObservation[];
  readonly btcPrice: number | null;
}

export async function loadSharedStructure(): Promise<SharedStructure> {
  const [gaps, cot] = await Promise.all([loadCmeGaps().catch(() => [] as CmeGap[]), loadCotRows().catch(() => [] as CotObservation[])]);
  return { gaps, cot, btcPrice: null };
}
