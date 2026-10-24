import { DEFAULT_TAKER_RATE } from "@/domain/fees";
import { hedgeDefaults, type HedgeParams } from "@/domain/hedge-point";
import { simulateHedge, summarizeHedge, BACKTEST_EQUITY_USD, type GammaPoint, type HedgeBacktestSummary, type HedgeSimTrade } from "@/domain/hedge-point-backtest";
import { dealerFeedCurrency } from "@/domain/dealer-gamma";

/**
 * The Hedge Point BACKTEST, stored in `backtests` apart from every real and
 * paper record. Order-Flow-Only runs over the 1-minute aggressor bars we
 * stored from Kraken public Trades. Full mode runs only over bars where a
 * point-in-time dealer-gamma snapshot WE stored was in force; otherwise it
 * reports insufficient data and is never reconstructed. Never a claim of
 * profitability.
 *
 * It covers every stored bar, back to each pair's first trade once the
 * history lane has read it. The work is split into calendar months: each
 * finished month is simulated once and stored as a chunk; the current month
 * is redone after 6 hours. A read computes at most a few missing months, so
 * a long history fills in over successive reads and the cron.
 */

const STALE_MS = 6 * 3_600_000;
/** Bars before a month that the simulation reads for its levels and ATR, not traded. */
const WARMUP_MS = 2 * 86_400_000;
const CHUNKS_PER_CALL = 4;

async function db() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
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

export interface StoredHedgeBacktest {
  readonly summary: HedgeBacktestSummary;
  readonly computedAt: string;
  readonly dataNote: string;
  readonly insufficient: boolean;
  /** Months simulated of the months stored, across pairs. */
  readonly monthsDone: number;
  readonly monthsTotal: number;
}

type ChunkResult = ReturnType<typeof simulateHedge> & { counts: { bars: number; flat: number; from: number | null; to: number | null } };

function monthsBetween(fromMs: number, toMs: number): number[] {
  const out: number[] = [];
  const d = new Date(fromMs);
  let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  while (t <= toMs) {
    out.push(t);
    const m = new Date(t);
    t = Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1);
  }
  return out;
}
const monthKey = (t: number) => new Date(t).toISOString().slice(0, 7);
const nextMonth = (t: number) => { const m = new Date(t); return Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1); };

async function computeChunk(variant: "full" | "flow", p: HedgeParams, pair: string, asset: string, month: number, now: number): Promise<ChunkResult | null> {
  const { readFlowBars } = await import("@/lib/order-flow.server");
  const end = Math.min(nextMonth(month), now);
  const bars = await readFlowBars(pair, month - WARMUP_MS, end);
  let gammaAt: ((t: number) => GammaPoint | null) | undefined;
  if (variant === "full") {
    const currency = dealerFeedCurrency(asset);
    if (!currency) return null;
    const { dealerGammaHistory } = await import("@/lib/dealer-gamma.server");
    const snaps = await dealerGammaHistory(currency, month - WARMUP_MS, end, p.gex_neutral_band_pct);
    let k = 0;
    gammaAt = (t: number) => {
      const close = t + 60_000;
      while (k + 1 < snaps.length && snaps[k + 1]!.observedAt <= close) k++;
      const s = snaps[k];
      if (!s || s.observedAt > close || close - s.observedAt > p.dealer_feed_age_s * 1000) return null;
      return { regime: s.regime, levels: s.levels.map((l) => ({ price: l.price, kind: l.kind })) };
    };
  }
  if (bars.length < p.min_bars + 2) return null;
  const r = simulateHedge({ pair, bars, params: p, feeRate: DEFAULT_TAKER_RATE, equityUsd: BACKTEST_EQUITY_USD, ...(gammaAt ? { gammaAt } : {}) });
  const own = bars.filter((b) => b.t >= month);
  return {
    ...r,
    trades: r.trades.filter((t) => t.openedAt >= month),
    counts: { bars: own.length, flat: own.filter((b) => (b.trades ?? 0) === 0).length, from: own[0]?.t ?? null, to: own.at(-1)?.t ?? null },
  };
}

/** Every stored month for the variant, computing at most `budget` missing ones. */
async function chunksFor(variant: "full" | "flow", p: HedgeParams, now: number, budget: number) {
  const d = await db();
  const kind = variant === "full" ? "hedge_point_full_chunk" : "hedge_point_flow_chunk";
  const params_hash = hashParams({ ...p, version: 0 });
  const runs: { pair: string; result: ChunkResult }[] = [];
  const notes: string[] = [];
  let done = 0, total = 0, left = budget;
  for (const asset of p.assets) {
    const pair = `${asset === "BTC" ? "XBT" : asset}/${p.quote}`;
    if (variant === "full" && !dealerFeedCurrency(asset)) {
      notes.push(`${pair}: Full mode not run: no options feed for ${asset}`);
      continue;
    }
    const { data: first } = await d.from("flow_bars").select("open_time").eq("pair", pair).order("open_time", { ascending: true }).limit(1).maybeSingle();
    if (!first) { notes.push(`${pair}: no stored aggressor data yet`); continue; }
    let firstMs = Date.parse(first.open_time);
    if (variant === "full") {
      const { data: g } = await d.from("dealer_gamma_snapshots").select("observed_at").eq("currency", dealerFeedCurrency(asset)!).order("observed_at", { ascending: true }).limit(1).maybeSingle();
      if (!g) { notes.push(`${pair}: no stored dealer-gamma snapshot`); continue; }
      firstMs = Math.max(firstMs, Date.parse(g.observed_at));
    }
    const months = monthsBetween(firstMs, now);
    total += months.length;
    const { data: stored } = await d.from("backtests").select("scope,result,computed_at").eq("kind", kind).eq("params_hash", params_hash).like("scope", `${pair}:%`);
    const byScope = new Map((stored ?? []).map((r) => [r.scope, r] as const));
    let bars = 0;
    for (const m of months) {
      const scope = `${pair}:${monthKey(m)}`;
      const row = byScope.get(scope);
      const finished = nextMonth(m) <= now;
      const fresh = row && (finished ? Date.parse(row.computed_at) >= nextMonth(m) : now - Date.parse(row.computed_at) < STALE_MS);
      if (row && fresh) {
        const r = row.result as unknown as ChunkResult | null;
        done++;
        if (r) { runs.push({ pair, result: r }); bars += r.counts.bars; }
        continue;
      }
      if (left <= 0) { if (row?.result) runs.push({ pair, result: row.result as unknown as ChunkResult }); continue; }
      left--;
      const r = await computeChunk(variant, p, pair, asset, m, now);
      await d.from("backtests").upsert({ kind, scope, params_hash, params: p as never, result: r as never, computed_at: new Date(now).toISOString(), candles_from: new Date(m).toISOString(), candles_to: new Date(Math.min(nextMonth(m), now)).toISOString() }, { onConflict: "kind,scope,params_hash" });
      done++;
      if (r) { runs.push({ pair, result: r }); bars += r.counts.bars; }
    }
    notes.push(`${pair}: ${bars.toLocaleString()} one-minute bars of Kraken aggressor data since ${new Date(firstMs).toISOString().slice(0, 10)} (${months.length} months)`);
  }
  return { runs, notes, done, total };
}

/** The Order-Flow-Only (or Full) trades over all stored history, for the probability engine. */
export async function hedgeTradesFor(variant: "full" | "flow", now = Date.now()): Promise<{ trades: HedgeSimTrade[]; note: string }> {
  const p = hedgeDefaults(variant, "kraken");
  const c = await chunksFor(variant, p, now, CHUNKS_PER_CALL);
  return { trades: c.runs.flatMap((r) => r.result.trades), note: `Hedge Point trades from ${c.done} of ${c.total} stored months. ${c.notes.join(" · ")}` };
}

/** Advances missing months in the background (cron). */
export async function advanceHedgeBacktests(now = Date.now()): Promise<number> {
  let n = 0;
  for (const v of ["flow", "full"] as const) n += (await chunksFor(v, hedgeDefaults(v, "kraken"), now, 2)).done;
  return n;
}

export async function hedgeBacktestFor(variant: "full" | "flow", params?: HedgeParams, now = Date.now()): Promise<StoredHedgeBacktest> {
  const p = params ?? hedgeDefaults(variant, "kraken");
  const c = await chunksFor(variant, p, now, CHUNKS_PER_CALL);
  const summary = summarizeHedge({
    mode: variant,
    runs: c.runs.map((r) => ({ pair: r.pair, counts: r.result.counts, result: r.result })),
    assumptions: [
      "Simulation, not a trading record, and not a claim of profitability.",
      "Entries fill at the next bar's open plus slippage against the trade; the historical spread is not known, so the spread check is not applied.",
      `Fees ${(DEFAULT_TAKER_RATE * 100).toFixed(2)}% per side; ${p.slippage_bps} bps slippage per fill; sized at ${p.risk_per_trade_pct}% risk of a nominal $${BACKTEST_EQUITY_USD.toLocaleString()}.`,
      "A candle that touches both the stop and the target is counted as a stop (labelled ambiguous).",
      "Simulated month by month; a setup open at a month boundary is not carried over (setups expire within minutes).",
      variant === "flow" ? "Levels: prior UTC-day high/low and prior 20-bar high/low, signal bar excluded." : "Levels and regime only from dealer-gamma snapshots stored at the time; bars without one are not traded.",
    ],
  });
  let insufficient = false;
  if (variant === "full" && (c.runs.length === 0 || (summary.bars > 0 && summary.barsWithoutGamma >= summary.bars * 0.95))) insufficient = true;
  const progress = c.done < c.total ? ` ${c.done} of ${c.total} months simulated so far; the rest fill in over the next minutes.` : "";
  const dataNote = `${insufficient ? "Insufficient point-in-time options data. " : ""}${c.notes.join(" · ")}.${progress}`;
  return { summary, computedAt: new Date(now).toISOString(), dataNote, insufficient, monthsDone: c.done, monthsTotal: c.total };
}
