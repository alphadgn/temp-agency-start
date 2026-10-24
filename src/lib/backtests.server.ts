import { readPerpsParams, PERPS_DEFAULTS, type PerpsParams } from "@/domain/kalshi-perps";
import { SHORT_DEFAULTS } from "@/domain/short";
import { simulatePerps, simulateShort, summarize, type Bar, type BacktestSummary, type SimTrade } from "@/domain/strategy-backtest";
import { DEFAULT_TAKER_RATE } from "@/domain/fees";

/**
 * Backtests of Short (paper) and Kalshi Perps over the longest hourly
 * history stored for BTC, ETH and SOL: Kraken's published OHLCVT files back
 * to each pair's first trade, then Kraken's live OHLC. Coinbase hourly
 * candles ("CB:BTC-USD", from Oct 2024) are used only where Kraken has none. Results are stored in `backtests`, apart from every real and paper
 * record, and labelled as simulations.
 */

export const BACKTEST_SINCE_MS = Date.UTC(2024, 9, 1);
export const BACKTEST_PRODUCTS = [
  { product: "BTC-USD", pair: "BTC" },
  { product: "ETH-USD", pair: "ETH" },
  { product: "SOL-USD", pair: "SOL" },
] as const;
const storeKey = (product: string) => `CB:${product}`;
const STALE_MS = 6 * 3_600_000;

async function db() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

/** Extends the hourly backtest history backwards from Coinbase, a few pages per call (run from the cron). */
export async function extendBacktestHistory(pagesPerProduct = 2, now = Date.now()): Promise<{ written: number; done: boolean }> {
  const d = await db();
  let written = 0;
  let done = true;
  for (const { product } of BACKTEST_PRODUCTS) {
    const key = storeKey(product);
    const [{ data: oldest }, { data: newest }] = await Promise.all([
      d.from("candles").select("open_time").eq("pair", key).eq("interval_minutes", 60).order("open_time", { ascending: true }).limit(1),
      d.from("candles").select("open_time").eq("pair", key).eq("interval_minutes", 60).order("open_time", { ascending: false }).limit(1),
    ]);
    // Forward: keep the newest hours current.
    const newestMs = newest?.[0] ? Date.parse(newest[0].open_time) : null;
    const ranges: { start: number; end: number }[] = [];
    if (newestMs !== null && now - newestMs > 2 * 3_600_000) ranges.push({ start: newestMs, end: Math.min(now, newestMs + 300 * 3_600_000) });
    // Backward: until 1 Oct 2024.
    let end = oldest?.[0] ? Date.parse(oldest[0].open_time) : now;
    for (let p = 0; p < pagesPerProduct && end > BACKTEST_SINCE_MS; p++) {
      const start = Math.max(BACKTEST_SINCE_MS, end - 300 * 3_600_000);
      ranges.push({ start, end });
      end = start;
    }
    if (end > BACKTEST_SINCE_MS) done = false;
    for (const r of ranges) {
      const url = `https://api.exchange.coinbase.com/products/${product}/candles?granularity=3600&start=${new Date(r.start).toISOString()}&end=${new Date(r.end).toISOString()}`;
      const res = await fetch(url, { headers: { "user-agent": "temp-agency-backtest" } }).catch(() => null);
      if (!res || !res.ok) {
        done = false;
        continue;
      }
      const rows = (await res.json().catch(() => [])) as unknown;
      if (!Array.isArray(rows)) continue;
      const nowIso = new Date().toISOString();
      const out = rows
        .filter((x): x is number[] => Array.isArray(x) && x.length >= 6 && x.every((v) => typeof v === "number"))
        .map(([t, low, high, open, close, vol]) => ({
          pair: key,
          interval_minutes: 60,
          open_time: new Date(t! * 1000).toISOString(),
          open: open!,
          high: high!,
          low: low!,
          close: close!,
          volume: vol!,
          source: "coinbase",
          updated_at: nowIso,
        }));
      if (out.length === 0) continue;
      const { error } = await d.from("candles").upsert(out, { onConflict: "pair,interval_minutes,open_time" });
      if (!error) written += out.length;
    }
  }
  return { written, done };
}

async function readHistory(product: string): Promise<Bar[]> {
  const d = await db();
  const { fetchAllPages } = await import("@/lib/paged");
  const rows = await fetchAllPages((from, to) =>
    d
      .from("candles")
      .select("open_time,open,high,low,close")
      .eq("pair", storeKey(product))
      .eq("interval_minutes", 60)
      .gte("open_time", new Date(BACKTEST_SINCE_MS).toISOString())
      .order("open_time", { ascending: true })
      .range(from, to),
  );
  return rows
    .map((r) => ({ t: Date.parse(r.open_time), o: Number(r.open), h: Number(r.high), l: Number(r.low), c: Number(r.close) }))
    .filter((b) => [b.t, b.o, b.h, b.l, b.c].every(Number.isFinite) && b.c > 0);
}

function hashParams(v: unknown): string {
  const s = JSON.stringify(v);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

export interface StoredBacktest {
  readonly kind: "short" | "kalshi_perps";
  readonly scope: string;
  readonly params: unknown;
  readonly summary: BacktestSummary;
  readonly computedAt: string;
  readonly candles: number;
}

/** The stored backtest, recomputed when older than 6 hours. Never throws: no history = null. */
export async function backtestFor(kind: "short" | "kalshi_perps", perps?: PerpsParams): Promise<StoredBacktest | null> {
  const d = await db();
  const params = kind === "short" ? SHORT_DEFAULTS : (perps ?? PERPS_DEFAULTS);
  const scope = "crypto:BTC,ETH,SOL:1h:full";
  const params_hash = hashParams(params);
  const { data: cached } = await d.from("backtests").select("*").eq("kind", kind).eq("scope", scope).eq("params_hash", params_hash).maybeSingle();
  if (cached && Date.now() - Date.parse(cached.computed_at) < STALE_MS) {
    const r = cached.result as unknown as { summary: BacktestSummary; candles: number };
    return { kind, scope, params: cached.params, summary: r.summary, computedAt: cached.computed_at, candles: r.candles };
  }
  // The longest hourly series stored for each coin: Kraken's published history to inception, Coinbase only where Kraken has none.
  const { hourlyHistory } = await import("@/lib/probability.server");
  const histories = await Promise.all(BACKTEST_PRODUCTS.map(async (p) => ({ pair: p.pair, bars: (await hourlyHistory(p.pair)).bars as Bar[] })));
  const candles = histories.reduce((s, h) => s + h.bars.length, 0);
  if (candles < 200) return cached ? { kind, scope, params: cached.params, summary: (cached.result as unknown as { summary: BacktestSummary }).summary, computedAt: cached.computed_at, candles } : null;
  const trades: SimTrade[] = [];
  for (const h of histories) {
    trades.push(...(kind === "short" ? simulateShort(h.pair, h.bars, SHORT_DEFAULTS, DEFAULT_TAKER_RATE) : simulatePerps(h.pair, h.bars, readPerpsParams(params))));
  }
  const from = Math.min(...histories.map((h) => h.bars[0]?.t ?? Infinity));
  const to = Math.max(...histories.map((h) => h.bars.at(-1)?.t ?? 0));
  const assumptions =
    kind === "short"
      ? [
          "Simulation over the longest stored hourly candles (Kraken's published history to each pair's first trade), not a trading record.",
          "Entry at the hourly close; stop and target filled at their level when the bar touches it, the stop first when both are touched.",
          `Fees ${(DEFAULT_TAKER_RATE * 100).toFixed(2)}% per side; $${SHORT_DEFAULTS.stake_usd} per short; one short per coin at a time; the current default settings.`,
        ]
      : [
          "Simulation over the longest stored hourly candles (Kraken's published history), not a trading record. Kalshi perps did not exist for most of this period.",
          `Leverage ${readPerpsParams(params).leverage}x on $${readPerpsParams(params).margin_usd} margin per position; isolated margin, so a position loses at most its margin plus fees.`,
          `Funding assumed at ${readPerpsParams(params).assumed_funding_pct_8h}% per 8 hours (no history for this period); fees ${(readPerpsParams(params).fee_rate * 100).toFixed(2)}% per side assumed.`,
          "A bar that opens through the stop fills at the open (a gap), or at liquidation if that is worse.",
        ];
  const summary = summarize(trades, assumptions, Number.isFinite(from) ? from : null, to || null);
  const row = {
    kind,
    scope,
    params_hash,
    params: params as never,
    result: { summary, candles } as never,
    candles_from: Number.isFinite(from) ? new Date(from).toISOString() : null,
    candles_to: to ? new Date(to).toISOString() : null,
    computed_at: new Date().toISOString(),
  };
  await d.from("backtests").upsert(row, { onConflict: "kind,scope,params_hash" });
  return { kind, scope, params, summary, computedAt: row.computed_at, candles };
}
