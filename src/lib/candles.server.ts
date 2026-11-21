import type { Candle } from "@/domain/indicators";
import {
  CANDLE_INTERVALS,
  STORE_FALLBACK_PAIRS,
  STORE_PAIRS,
  TRADES_EXTENDED,
  applyTradesPage,
  dedupeCandlesByOpenTime,
  isCandleInterval,
  parseKrakenOhlc,
  parseKrakenTrades,
  startBackfill,
  storeIsFresh,
  syncDue,
  type BackfillState,
  type StoredCandle,
} from "@/domain/candles";

/**
 * The historical price store (`candles`). Public Kraken data only, written
 * only by server code. Indicator reads go through `ohlcCandles` in
 * kraken.server.ts, which asks `readStoredCandles` first and falls back to a
 * live fetch, so RSI, the mean, EMA, VWAP and breakouts are warm on the first
 * run after a deploy. The per-minute cron keeps it current (`syncCandles`)
 * and extends 1h and 1d back from Kraken's Trades history
 * (`extendCandlesFromTrades`).
 */

async function db() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

const STORE_LIMIT = 720;
/** 1-minute candles are kept 90 days (the published-history load keeps the same window). */
const ONE_MINUTE_RETENTION_MS = 90 * 86_400_000;

/** The newest candles for a store pair and interval, oldest first, or null when the store is not current. */
export async function readStoredCandles(pairId: string, intervalMinutes: number, now = Date.now()): Promise<Candle[] | null> {
  if (!isCandleInterval(intervalMinutes)) return null;
  try {
    const d = await db();
    const { data, error } = await d
      .from("candles")
      .select("open_time,open,high,low,close,volume,updated_at")
      .eq("pair", pairId)
      .eq("interval_minutes", intervalMinutes)
      .order("open_time", { ascending: false })
      .limit(STORE_LIMIT);
    if (error || !data || data.length === 0) return null;
    const at = (r: { open_time: string; updated_at: string }) => ({ openMs: Date.parse(r.open_time), updatedMs: Date.parse(r.updated_at) });
    if (!storeIsFresh(at(data[0]!), data[1] ? at(data[1]) : null, intervalMinutes, now)) return null;
    return data
      .map((r) => ({ t: Date.parse(r.open_time), o: Number(r.open), h: Number(r.high), l: Number(r.low), c: Number(r.close), v: Number(r.volume) }))
      .filter((c) => [c.t, c.o, c.h, c.l, c.c, c.v].every(Number.isFinite) && c.c > 0)
      .reverse();
  } catch {
    return null;
  }
}

/** Upsert candles. OHLC rows overwrite (the forming candle updates); Trades-built rows never overwrite an OHLC row. */
export async function upsertCandles(pairId: string, intervalMinutes: number, candles: readonly StoredCandle[], source: "ohlc" | "trades" = "ohlc"): Promise<number> {
  const unique = dedupeCandlesByOpenTime(candles);
  if (!isCandleInterval(intervalMinutes) || unique.length === 0) return 0;
  const d = await db();
  const nowIso = new Date().toISOString();
  let written = 0;
  for (let i = 0; i < unique.length; i += 500) {
    const rows = unique.slice(i, i + 500).map((c) => ({
      pair: pairId,
      interval_minutes: intervalMinutes,
      open_time: new Date(c.t).toISOString(),
      open: c.o,
      high: c.h,
      low: c.l,
      close: c.c,
      volume: c.v,
      vwap: c.vwap,
      trades: c.trades,
      source,
      updated_at: nowIso,
    }));
    const { error } = await d
      .from("candles")
      .upsert(rows, { onConflict: "pair,interval_minutes,open_time", ignoreDuplicates: source === "trades" });
    if (error) throw new Error(error.message);
    written += rows.length;
  }
  return written;
}

async function storeSpecs() {
  const { assetPairs } = await import("@/lib/kraken.server");
  const specs = await assetPairs();
  const out: { pairId: string; spec: NonNullable<ReturnType<typeof specs.get>> }[] = [];
  for (const p of STORE_PAIRS) {
    const spec = specs.get(p) ?? specs.get(STORE_FALLBACK_PAIRS[p] ?? "");
    if (spec) out.push({ pairId: spec.canonicalId, spec });
  }
  return out;
}

async function newestOpenMs(pairId: string, intervalMinutes: number): Promise<number | null> {
  const d = await db();
  const { data } = await d
    .from("candles")
    .select("open_time")
    .eq("pair", pairId)
    .eq("interval_minutes", intervalMinutes)
    .eq("source", "ohlc")
    .order("open_time", { ascending: false })
    .limit(1);
  return data?.[0] ? Date.parse(data[0].open_time) : null;
}

async function oldestOpenMs(pairId: string, intervalMinutes: number): Promise<number | null> {
  const d = await db();
  const { data } = await d
    .from("candles")
    .select("open_time")
    .eq("pair", pairId)
    .eq("interval_minutes", intervalMinutes)
    .order("open_time", { ascending: true })
    .limit(1);
  return data?.[0] ? Date.parse(data[0].open_time) : null;
}

/**
 * Pull new OHLC candles for every store pair and due interval (every interval
 * when `force`). Re-reads from the newest stored candle so a candle written
 * while still forming is overwritten once it closes.
 */
export async function syncCandles(now = Date.now(), opts: { force?: boolean } = {}): Promise<{ written: number; failed: string[] }> {
  const { ohlcLive } = await import("@/lib/kraken.server");
  const failed: string[] = [];
  let written = 0;
  for (const { pairId, spec } of await storeSpecs()) {
    for (const interval of CANDLE_INTERVALS) {
      if (!opts.force && !syncDue(interval, now)) continue;
      try {
        const newest = await newestOpenMs(pairId, interval);
        const since = newest === null ? undefined : Math.floor(newest / 1000) - 1;
        const candles = await ohlcLive(spec, interval, since);
        written += await upsertCandles(pairId, interval, candles, "ohlc");
      } catch (e) {
        failed.push(`${pairId} ${interval}m: ${e instanceof Error ? e.message.slice(0, 120) : "failed"}`);
      }
    }
  }
  return { written, failed };
}

type BackfillRow = {
  pair: string;
  interval_minutes: number;
  period_start: string;
  cursor: string;
  o: number | null;
  h: number | null;
  l: number | null;
  c: number | null;
  v: number;
  pv: number;
  trades: number;
  empty_periods: number;
  exhausted: boolean;
  updated_at: string;
};

const toState = (r: BackfillRow): BackfillState => ({
  periodStart: Date.parse(r.period_start),
  cursor: r.cursor,
  o: r.o === null ? null : Number(r.o),
  h: r.h === null ? null : Number(r.h),
  l: r.l === null ? null : Number(r.l),
  c: r.c === null ? null : Number(r.c),
  v: Number(r.v),
  pv: Number(r.pv),
  trades: r.trades,
  emptyPeriods: r.empty_periods,
  exhausted: r.exhausted,
});

/**
 * Extend 1h and 1d candles further back than OHLC reaches, from Kraken's
 * public Trades history, a few pages per call. Resumable: the cursor and the
 * partial period live in `candle_backfill`, so a period that needs more pages
 * than one call allows simply continues next time. Stops for a pair once it
 * finds a run of empty periods (before the pair was listed).
 */
export async function extendCandlesFromTrades(budgetPages = 3): Promise<{ pages: number; candles: number; notes: string[] }> {
  const d = await db();
  const { publicTrades } = await import("@/lib/kraken.server");
  const notes: string[] = [];
  const specs = await storeSpecs();
  const { data: rows } = await d.from("candle_backfill").select("*");
  const states = new Map<string, BackfillRow>(((rows ?? []) as unknown as BackfillRow[]).map((r) => [`${r.pair}|${r.interval_minutes}`, r]));
  const jobs: { pairId: string; spec: (typeof specs)[number]["spec"]; interval: number; row: BackfillRow | null }[] = [];
  for (const { pairId, spec } of specs) {
    for (const interval of TRADES_EXTENDED) {
      const row = states.get(`${pairId}|${interval}`) ?? null;
      if (row?.exhausted) continue;
      jobs.push({ pairId, spec, interval, row });
    }
  }
  // Least recently advanced first.
  jobs.sort((a, b) => Date.parse(a.row?.updated_at ?? "1970-01-01") - Date.parse(b.row?.updated_at ?? "1970-01-01"));
  let pages = 0;
  let built = 0;
  for (const job of jobs) {
    if (pages >= budgetPages) break;
    let state: BackfillState;
    if (job.row) state = toState(job.row);
    else {
      const oldest = await oldestOpenMs(job.pairId, job.interval);
      if (oldest === null) continue; // OHLC first
      state = startBackfill(oldest, job.interval);
    }
    try {
      const page = await publicTrades(job.spec, state.cursor);
      pages += 1;
      const r = applyTradesPage(state, parseKrakenTrades(page.trades), page.last, job.interval);
      if (r.candle) {
        built += await upsertCandles(job.pairId, job.interval, [r.candle], "trades");
      }
      state = r.state;
      if (state.exhausted) notes.push(`${job.pairId} ${job.interval}m: no trades for a run of periods; history starts here`);
    } catch (e) {
      notes.push(`${job.pairId} ${job.interval}m: ${e instanceof Error ? e.message.slice(0, 120) : "failed"}`);
      continue;
    }
    const { error } = await d.from("candle_backfill").upsert({
      pair: job.pairId,
      interval_minutes: job.interval,
      period_start: new Date(state.periodStart).toISOString(),
      cursor: state.cursor,
      o: state.o, h: state.h, l: state.l, c: state.c,
      v: state.v, pv: state.pv, trades: state.trades,
      empty_periods: state.emptyPeriods,
      exhausted: state.exhausted,
      updated_at: new Date().toISOString(),
    }, { onConflict: "pair,interval_minutes" });
    if (error) notes.push(`${job.pairId} ${job.interval}m: state not saved: ${error.message}`);
  }
  return { pages, candles: built, notes };
}

/** 1-minute candles are kept 90 days; every other interval is kept. */
export async function pruneCandles(now = Date.now()): Promise<void> {
  const d = await db();
  await d.from("candles").delete().eq("interval_minutes", 1).lt("open_time", new Date(now - ONE_MINUTE_RETENTION_MS).toISOString());
}
