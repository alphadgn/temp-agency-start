import {
  EVENT_SERIES,
  backtestEventEdge,
  dailyEventTicker,
  decideEventMarket,
  hourlySigma,
  nearStrikes,
  priceEventMarket,
  type EventBacktest,
  type EventDecision,
  type EventEdgeParams,
  type SettledSample,
} from "@/domain/kalshi-event-edge";
import { tradeStats, type TradeStats } from "@/domain/probability";

/**
 * Kalshi Event Edge data and decisions. Public Kalshi market data only (no
 * key, no order call): open markets for the scanner, settled markets and their
 * hourly quotes for the backtest. Endpoints from docs.kalshi.com:
 * GET /markets, GET /events/{ticker}, GET /series/{s}/events/{e}/candlesticks,
 * GET /historical/markets, GET /historical/markets/{ticker}/candlesticks.
 */

const BASE = "https://api.elections.kalshi.com/trade-api/v2";
const DAY = 86_400_000;
const MARKETS_PER_DAY = 8;
const STRIKE_BAND_PCT = 3;

async function db() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function kget(path: string, attempt = 0): Promise<Record<string, unknown>> {
  if (path.startsWith("/historical/")) await sleep(250);
  const res = await fetch(`${BASE}${path}`, { headers: { accept: "application/json", "user-agent": "tempagency.wtf" } });
  if (res.status === 429 && attempt < 2) {
    await sleep(1500 * (attempt + 1));
    return kget(path, attempt + 1);
  }
  if (res.status === 404) return {};
  if (!res.ok) throw new Error(`Kalshi ${res.status} on ${path.split("?")[0]}`);
  return (await res.json()) as Record<string, unknown>;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

interface RawMarket {
  ticker: string;
  event_ticker: string;
  strike_type: string;
  floor_strike?: number | null;
  cap_strike?: number | null;
  close_time: string;
  result?: string;
  expiration_value?: string;
  status?: string;
  yes_ask_dollars?: string;
  yes_bid_dollars?: string;
}

type Quote = [number, number | null, number | null];

/** One hourly candle's [end_ms, yes_bid close, yes_ask close]; live and historical shapes differ. */
function quoteOf(c: Record<string, unknown>): Quote | null {
  const end = num(c["end_period_ts"]);
  if (end === null) return null;
  const side = (k: string) => {
    const o = (c[k] ?? {}) as Record<string, unknown>;
    return num(o["close_dollars"] ?? o["close"]);
  };
  return [end * 1000, side("yes_bid"), side("yes_ask")];
}

async function feeMultiplierOf(series: string): Promise<number> {
  const r = (await kget(`/series/${series}`)) as { series?: { fee_multiplier?: number } };
  return typeof r.series?.fee_multiplier === "number" ? r.series.fee_multiplier : 1;
}

/** Hourly close that had finished before t, from the store: strikes are picked without look-ahead. */
async function spotBefore(pair: string, t: number): Promise<number | null> {
  const d = await db();
  const { data } = await d
    .from("candles")
    .select("close")
    .eq("pair", pair)
    .eq("interval_minutes", 60)
    .lte("open_time", new Date(t - 3_600_000).toISOString())
    .order("open_time", { ascending: false })
    .limit(1);
  const c = data?.[0] ? Number(data[0].close) : NaN;
  return Number.isFinite(c) && c > 0 ? c : null;
}

/** Store one settled daily event: near-the-money strikes chosen from the price 24h before the close. */
async function ingestDay(spec: (typeof EVENT_SERIES)[number], day: Date, fee: number): Promise<{ calls: number; stored: number; missing: boolean }> {
  const ev = dailyEventTicker(spec.series, day);
  let calls = 1;
  let historical = false;
  const live = (await kget(`/events/${ev}?with_nested_markets=true`)) as { event?: { markets?: RawMarket[] }; markets?: RawMarket[] };
  let markets: RawMarket[] = (live.event?.markets?.length ? live.event.markets : live.markets) ?? [];
  if (markets.length === 0) {
    calls++;
    historical = true;
    markets = ((await kget(`/historical/markets?event_ticker=${ev}&limit=200`)) as { markets?: RawMarket[] }).markets ?? [];
  }
  const settled = markets.filter((m) => m.result === "yes" || m.result === "no");
  if (settled.length === 0) return { calls, stored: 0, missing: markets.length === 0 };
  const closeMs = Date.parse(settled[0]!.close_time);
  const ref = await spotBefore(spec.pair, closeMs - DAY);
  if (ref === null) return { calls, stored: 0, missing: false };
  const strikeOf = (m: RawMarket) => (m.strike_type === "less" ? (m.cap_strike ?? 0) : (m.floor_strike ?? 0));
  const chosen = nearStrikes(settled.map((m) => ({ m, strike: strikeOf(m) })).filter((x) => x.strike > 0), ref, STRIKE_BAND_PCT, MARKETS_PER_DAY).map((x) => x.m);
  const start = Math.floor((closeMs - 25 * 3_600_000) / 1000);
  const end = Math.floor(closeMs / 1000);
  const quotes = new Map<string, Quote[]>();
  if (!historical) {
    calls++;
    const r = (await kget(`/series/${spec.series}/events/${ev}/candlesticks?start_ts=${start}&end_ts=${end}&period_interval=60`)) as { market_tickers?: string[]; market_candlesticks?: Record<string, unknown>[][] };
    (r.market_tickers ?? []).forEach((t, i) => quotes.set(t, (r.market_candlesticks?.[i] ?? []).map(quoteOf).filter((q): q is Quote => q !== null)));
  } else {
    for (const m of chosen) {
      calls++;
      const r = (await kget(`/historical/markets/${m.ticker}/candlesticks?start_ts=${start}&end_ts=${end}&period_interval=60`)) as { candlesticks?: Record<string, unknown>[] };
      quotes.set(m.ticker, (r.candlesticks ?? []).map(quoteOf).filter((q): q is Quote => q !== null));
    }
  }
  const rows = chosen.map((m) => ({
    ticker: m.ticker,
    event_ticker: m.event_ticker,
    series: spec.series,
    asset: spec.asset,
    strike_type: m.strike_type,
    floor_strike: m.floor_strike ?? null,
    cap_strike: m.cap_strike ?? null,
    close_time: m.close_time,
    result: m.result!,
    expiration_value: num(m.expiration_value),
    fee_multiplier: fee,
    quotes: (quotes.get(m.ticker) ?? []) as never,
  }));
  if (rows.length > 0) {
    const d = await db();
    const { error } = await d.from("kalshi_settled_markets").upsert(rows, { onConflict: "ticker" });
    if (error) throw new Error(error.message);
  }
  return { calls, stored: rows.length, missing: false };
}

const dayOf = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Walk each series: first the settled days since the newest one tried, then
 * further back, until 45 days in a row have no daily event (the series start).
 * The cursor is saved after every day, so a failure never repeats work.
 */
export async function syncSettledKalshi(now = Date.now(), budgetCalls = 40): Promise<{ stored: number; calls: number; notes: string[] }> {
  const d = await db();
  const notes: string[] = [];
  let calls = 0;
  let stored = 0;
  const { data: cursors } = await d.from("kalshi_history_cursors").select("*");
  const yesterday = new Date(Math.floor(now / DAY) * DAY - DAY);
  for (const spec of EVENT_SERIES) {
    if (calls >= budgetCalls) break;
    try {
      const fee = await feeMultiplierOf(spec.series);
      calls++;
      const cur = (cursors ?? []).find((c) => c.series === spec.series) ?? { series: spec.series, oldest_tried: null, newest_tried: null, misses: 0, done: false };
      const next = { ...cur };
      const save = () => d.from("kalshi_history_cursors").upsert({ ...next, updated_at: new Date().toISOString() }, { onConflict: "series" });
      let fwd = cur.newest_tried ? new Date(dayOf(cur.newest_tried).getTime() + DAY) : yesterday;
      while (fwd.getTime() <= yesterday.getTime() && calls < budgetCalls) {
        const r = await ingestDay(spec, fwd, fee);
        calls += r.calls;
        stored += r.stored;
        next.newest_tried = iso(fwd);
        if (!next.oldest_tried) next.oldest_tried = iso(fwd);
        fwd = new Date(fwd.getTime() + DAY);
        await save();
      }
      while (!next.done && calls < budgetCalls) {
        const back = new Date(dayOf(next.oldest_tried ?? iso(yesterday)).getTime() - DAY);
        const r = await ingestDay(spec, back, fee);
        calls += r.calls;
        stored += r.stored;
        next.oldest_tried = iso(back);
        next.misses = r.missing ? next.misses + 1 : 0;
        if (next.misses >= 45) next.done = true;
        await save();
      }
    } catch (e) {
      notes.push(`${spec.series}: ${e instanceof Error ? e.message.slice(0, 80) : "error"}`);
    }
  }
  return { stored, calls, notes };
}

export interface SettledCoverage {
  readonly series: string;
  readonly asset: string;
  readonly markets: number;
  readonly from: string | null;
  readonly to: string | null;
  readonly complete: boolean;
}

export async function settledCoverage(): Promise<SettledCoverage[]> {
  const d = await db();
  const { data: cursors } = await d.from("kalshi_history_cursors").select("series,done");
  const out: SettledCoverage[] = [];
  for (const s of EVENT_SERIES) {
    const [{ count }, first, last] = await Promise.all([
      d.from("kalshi_settled_markets").select("ticker", { count: "exact", head: true }).eq("series", s.series),
      d.from("kalshi_settled_markets").select("close_time").eq("series", s.series).order("close_time", { ascending: true }).limit(1),
      d.from("kalshi_settled_markets").select("close_time").eq("series", s.series).order("close_time", { ascending: false }).limit(1),
    ]);
    out.push({
      series: s.series,
      asset: s.asset,
      markets: count ?? 0,
      from: first.data?.[0]?.close_time ?? null,
      to: last.data?.[0]?.close_time ?? null,
      complete: (cursors ?? []).some((c) => c.series === s.series && c.done),
    });
  }
  return out;
}

async function readSamples(): Promise<SettledSample[]> {
  const d = await db();
  const out: SettledSample[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await d
      .from("kalshi_settled_markets")
      .select("ticker,asset,strike_type,floor_strike,cap_strike,close_time,result,fee_multiplier,quotes")
      .order("close_time", { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of data ?? []) {
      out.push({
        ticker: r.ticker,
        asset: r.asset,
        spec: { strikeType: r.strike_type, floor: r.floor_strike, cap: r.cap_strike },
        closeMs: Date.parse(r.close_time),
        result: r.result === "yes" ? "yes" : "no",
        feeMultiplier: Number(r.fee_multiplier) || 1,
        quotes: (Array.isArray(r.quotes) ? r.quotes : []) as unknown as Quote[],
      });
    }
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

export interface EventEdgeBacktestReport {
  readonly computedAt: string;
  readonly params: EventEdgeParams;
  readonly coverage: SettledCoverage[];
  readonly summary: Omit<EventBacktest, "trades"> & { readonly stats: TradeStats; readonly byAsset: Record<string, TradeStats>; readonly stops: number };
  readonly recent: EventBacktest["trades"];
}

function hashParams(v: unknown): string {
  const s = JSON.stringify(v);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h.toString(16);
}

/** Settled-contract backtest, cached per settings until new settled markets arrive or six hours pass. */
export async function eventEdgeBacktest(p: EventEdgeParams, now = Date.now()): Promise<EventEdgeBacktestReport> {
  const d = await db();
  const coverage = await settledCoverage();
  const total = coverage.reduce((s, c) => s + c.markets, 0);
  const scope = `kalshi:crypto:${total}`;
  const params_hash = hashParams(p);
  const { data: cached } = await d.from("backtests").select("result,computed_at").eq("kind", "event_edge").eq("scope", scope).eq("params_hash", params_hash).maybeSingle();
  if (cached && now - Date.parse(cached.computed_at) < 6 * 3_600_000) return cached.result as unknown as EventEdgeBacktestReport;
  const { readSeries } = await import("@/lib/probability.server");
  const samples = await readSamples();
  const bars: Record<string, { t: number; c: number }[]> = {};
  for (const s of EVENT_SERIES) {
    const mine = samples.filter((x) => x.asset === s.asset);
    if (mine.length === 0) continue;
    const first = Math.min(...mine.map((x) => x.closeMs));
    bars[s.asset] = (await readSeries(s.pair, 60, first - (p.vol_lookback_hours + 48) * 3_600_000)).map((b) => ({ t: b.t, c: b.c }));
  }
  const bt = backtestEventEdge(samples, bars, p);
  const asTrades = bt.trades.map((t) => ({ pair: t.asset, openedAt: t.openedAt, closedAt: t.closedAt, pnlUsd: t.pnlUsd }));
  const byAsset: Record<string, TradeStats> = {};
  for (const a of new Set(bt.trades.map((t) => t.asset))) byAsset[a] = tradeStats(asTrades.filter((t) => t.pair === a));
  const { trades, ...rest } = bt;
  const report: EventEdgeBacktestReport = {
    computedAt: new Date(now).toISOString(),
    params: p,
    coverage,
    summary: { ...rest, stats: tradeStats(asTrades), byAsset, stops: trades.filter((t) => t.exit === "stop").length },
    recent: trades.slice(-12).reverse(),
  };
  await d.from("backtests").upsert(
    { kind: "event_edge", scope, params_hash, params: p as never, result: report as never, candles_from: bt.fromMs ? new Date(bt.fromMs).toISOString() : null, candles_to: bt.toMs ? new Date(bt.toMs).toISOString() : null, computed_at: report.computedAt },
    { onConflict: "kind,scope,params_hash" },
  );
  return report;
}

export interface ScanRow {
  readonly ticker: string;
  readonly asset: string;
  readonly title: string;
  readonly closeTime: string;
  readonly hoursLeft: number;
  readonly yesBid: number | null;
  readonly yesAsk: number | null;
  readonly decision: EventDecision;
}

export interface EventScan {
  readonly at: string;
  readonly inputs: { asset: string; spot: number | null; sigma: number | null; source: string }[];
  readonly rows: ScanRow[];
  readonly marketsSeen: number;
}

/** What the model would do on every open crypto threshold market right now. Reads only. */
export async function scanEventEdge(p: EventEdgeParams, spentTodayUsd: number, now = Date.now()): Promise<EventScan> {
  const { spotMarkCents } = await import("@/lib/kraken-board.server");
  const { readStoredCandles } = await import("@/lib/candles.server");
  const inputs: EventScan["inputs"] = [];
  const rows: ScanRow[] = [];
  let seen = 0;
  for (const s of EVENT_SERIES) {
    const [cents, hourly] = await Promise.all([spotMarkCents(s.pair), readStoredCandles(s.pair, 60, now)]);
    const spot = cents === null ? null : cents / 100;
    const sigma = hourly && hourly.length > p.vol_lookback_hours ? hourlySigma(hourly.slice(-p.vol_lookback_hours - 1).map((b) => b.c)) : null;
    inputs.push({ asset: s.asset, spot, sigma, source: `Kraken ${s.pair} bid; ${p.vol_lookback_hours}h realised vol from stored hourly candles` });
    const minTs = Math.floor((now + p.min_hours_left * 3_600_000) / 1000);
    const maxTs = Math.floor((now + p.max_hours_left * 3_600_000) / 1000);
    const r = (await kget(`/markets?series_ticker=${s.series}&status=open&min_close_ts=${minTs}&max_close_ts=${maxTs}&limit=1000`)) as { markets?: (RawMarket & { title?: string; yes_sub_title?: string })[] };
    const fee = await feeMultiplierOf(s.series);
    for (const m of r.markets ?? []) {
      seen++;
      const hoursLeft = (Date.parse(m.close_time) - now) / 3_600_000;
      const yesAsk = num(m.yes_ask_dollars);
      const yesBid = num(m.yes_bid_dollars);
      const pYes = spot !== null && sigma !== null ? priceEventMarket({ strikeType: m.strike_type, floor: m.floor_strike ?? null, cap: m.cap_strike ?? null }, spot, sigma, hoursLeft) : null;
      const decision = decideEventMarket({ pYes, yesAsk: yesAsk === 0 ? null : yesAsk, yesBid: yesBid === 0 ? null : yesBid, hoursLeft, feeMultiplier: fee, params: p, roomUsd: Math.max(0, p.daily_cap_usd - spentTodayUsd) });
      rows.push({ ticker: m.ticker, asset: s.asset, title: `${m.title ?? m.ticker}: ${m.yes_sub_title ?? ""}`.trim(), closeTime: m.close_time, hoursLeft: Math.round(hoursLeft * 10) / 10, yesBid, yesAsk, decision });
    }
  }
  rows.sort((a, b) => (b.decision.edgePts ?? -999) - (a.decision.edgePts ?? -999));
  return { at: new Date(now).toISOString(), inputs, rows: rows.slice(0, 25), marketsSeen: seen };
}
