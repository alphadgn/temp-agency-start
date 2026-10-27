import { DEFAULT_TAKER_RATE } from "@/domain/fees";
import { PERPS_DEFAULTS, atr, readPerpsParams, type PerpsParams } from "@/domain/kalshi-perps";
import { PULLBACK_DEFAULTS } from "@/domain/pullback";
import { SHORT_DEFAULTS } from "@/domain/short";
import {
  analogues,
  monteCarlo,
  regimeSplit,
  tradeStats,
  walkForward,
  type AnalogueResult,
  type Candle,
  type MonteCarloResult,
  type RegimeSplit,
  type TradeLike,
  type TradeStats,
  type WalkForwardResult,
} from "@/domain/probability";
import {
  REENTRY_SIM_DEFAULTS,
  simulatePerps,
  simulatePullback,
  simulateReentry,
  simulateShort,
  type Bar,
  type ReentrySim,
  type SimTrade,
} from "@/domain/strategy-backtest";

/**
 * The probability engine for every strategy page: the strategy replayed over
 * the longest point-in-time history we store, then walk-forward, Monte Carlo,
 * regime splits and historical analogues for each pair's current setup.
 * Results are stored in `backtests` (kind "probability"), apart from every
 * real and paper record, and recomputed after 6 hours.
 */

export type ProbabilityKind = "reentry" | "pullback" | "short" | "kalshi_perps" | "hedge_point_flow";

export interface ProbabilityReport {
  readonly kind: ProbabilityKind;
  readonly computedAt: string;
  readonly history: readonly { pair: string; source: string; candles: number; from: number | null; to: number | null }[];
  readonly backtest: TradeStats & { readonly fromMs: number | null; readonly toMs: number | null };
  readonly walkForward: WalkForwardResult | null;
  readonly monteCarlo: MonteCarloResult;
  readonly regimes: RegimeSplit;
  readonly analogues: readonly ({ pair: string; stopPct: number; targetPct: number; side: "long" | "short" } & AnalogueResult)[];
  readonly notes: readonly string[];
}

const STALE_MS = 6 * 3_600_000;
/** Assets and the stored series tried for each, longest first. */
const ASSETS = [
  { asset: "BTC", series: ["XBT/USD", "XBT/USDC", "CB:BTC-USD"] },
  { asset: "ETH", series: ["ETH/USD", "ETH/USDC", "CB:ETH-USD"] },
  { asset: "SOL", series: ["SOL/USD", "SOL/USDC", "CB:SOL-USD"] },
] as const;
/** Monte Carlo account: nominal, so the probabilities scale with the stake. */
export const MC_START_EQUITY_USD = 100;
export const MC_FLOOR_USD = 30;

async function db() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

/** One stored series in a single call, oldest first. */
export async function readSeries(pair: string, interval: number, fromMs?: number): Promise<Candle[]> {
  const d = await db();
  const { data, error } = await d.rpc("candle_series", {
    p_pair: pair,
    p_interval: interval,
    ...(fromMs !== undefined ? { p_from: new Date(fromMs).toISOString() } : {}),
  });
  if (error) throw new Error(error.message);
  const rows = (Array.isArray(data) ? data : []) as unknown as (number | string)[][];
  return rows
    .map((r) => ({ t: Number(r[0]), o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]), v: Number(r[5] ?? 0) }))
    .filter((b) => [b.t, b.o, b.h, b.l, b.c].every(Number.isFinite) && b.c > 0);
}

const seriesCache = new Map<string, { at: number; n: number; bars: Candle[] }>();

/** The longest hourly series stored for an asset. */
const inflight = new Map<string, Promise<{ pair: string; bars: Candle[] }>>();

/** The longest hourly series stored for an asset; concurrent callers share one read. */
export function hourlyHistory(asset: "BTC" | "ETH" | "SOL"): Promise<{ pair: string; bars: Candle[] }> {
  const running = inflight.get(asset);
  if (running) return running;
  const p = readLongestHourly(asset).finally(() => inflight.delete(asset));
  inflight.set(asset, p);
  return p;
}

async function readLongestHourly(asset: "BTC" | "ETH" | "SOL"): Promise<{ pair: string; bars: Candle[] }> {
  const a = ASSETS.find((x) => x.asset === asset)!;
  const d = await db();
  // Count first (cheap), then read only the longest series once.
  let pick: { pair: string; n: number } = { pair: a.series[0], n: 0 };
  for (const pair of a.series) {
    const { count } = await d.from("candles").select("pair", { count: "exact", head: true }).eq("pair", pair).eq("interval_minutes", 60);
    if ((count ?? 0) > pick.n) pick = { pair, n: count ?? 0 };
  }
  if (pick.n === 0) return { pair: pick.pair, bars: [] };
  const cached = seriesCache.get(pick.pair);
  if (cached && Date.now() - cached.at < 10 * 60_000 && cached.n === pick.n) return { pair: pick.pair, bars: cached.bars };
  const bars = await readSeries(pick.pair, 60);
  seriesCache.set(pick.pair, { at: Date.now(), n: pick.n, bars });
  return { pair: pick.pair, bars };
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

/** Parameters each kind is replayed with, and the stop/target the analogues use. */
interface KindPlan {
  readonly params: unknown;
  readonly side: "long" | "short";
  readonly variants: (pair: string, bars: Bar[]) => Record<string, SimTrade[]>;
  readonly exits: (bars: readonly Candle[]) => { stopPct: number; targetPct: number; horizonBars: number } | null;
}

function planFor(kind: Exclude<ProbabilityKind, "hedge_point_flow">, raw?: Record<string, unknown>, feeRate: number = DEFAULT_TAKER_RATE): KindPlan {
  if (kind === "reentry") {
    const p: ReentrySim = { ...REENTRY_SIM_DEFAULTS, ...(raw as Partial<ReentrySim> | undefined) };
    return {
      params: p,
      side: "long",
      variants: (pair, bars) => ({
        [`entry ${p.entry_pct}%`]: simulateReentry(pair, bars, p, feeRate),
        [`entry ${(p.entry_pct * 0.75).toFixed(2)}%`]: simulateReentry(pair, bars, { ...p, entry_pct: p.entry_pct * 0.75 }, feeRate),
        [`entry ${(p.entry_pct * 1.5).toFixed(2)}%`]: simulateReentry(pair, bars, { ...p, entry_pct: p.entry_pct * 1.5 }, feeRate),
      }),
      exits: () => ({ stopPct: p.stop_loss_pct, targetPct: p.take_profit_pct, horizonBars: Math.round(p.max_hold_hours ?? 72) }),
    };
  }
  if (kind === "short") {
    const p = { ...SHORT_DEFAULTS, ...(raw ?? {}) } as typeof SHORT_DEFAULTS;
    return {
      params: p,
      side: "short",
      variants: (pair, bars) => ({
        [`entry ${p.entry_pct}%`]: simulateShort(pair, bars, p, feeRate),
        [`entry ${(p.entry_pct * 0.75).toFixed(2)}%`]: simulateShort(pair, bars, { ...p, entry_pct: p.entry_pct * 0.75 }, feeRate),
        [`entry ${(p.entry_pct * 1.5).toFixed(2)}%`]: simulateShort(pair, bars, { ...p, entry_pct: p.entry_pct * 1.5 }, feeRate),
      }),
      exits: () => ({ stopPct: p.stop_loss_pct, targetPct: p.take_profit_pct, horizonBars: Math.round(p.max_hold_hours ?? 72) }),
    };
  }
  if (kind === "pullback") {
    const p = { ...PULLBACK_DEFAULTS, ...(raw ?? {}) } as typeof PULLBACK_DEFAULTS;
    return {
      params: p,
      side: "long",
      variants: (pair, bars) => ({
        [`R:R ${p.min_reward_risk}`]: simulatePullback(pair, bars, p, feeRate),
        [`R:R ${(p.min_reward_risk * 0.75).toFixed(2)}`]: simulatePullback(pair, bars, { ...p, min_reward_risk: Math.max(0.5, p.min_reward_risk * 0.75) }, feeRate),
        [`R:R ${(p.min_reward_risk * 1.5).toFixed(2)}`]: simulatePullback(pair, bars, { ...p, min_reward_risk: p.min_reward_risk * 1.5 }, feeRate),
      }),
      exits: (bars) => {
        const last = bars.slice(-5);
        if (last.length < 5) return null;
        const close = last.at(-1)!.c;
        const swing = Math.min(...last.map((b) => b.l)) * (1 - p.stop_buffer_pct / 100);
        const stopPct = ((close - swing) / close) * 100;
        return stopPct > 0 ? { stopPct, targetPct: stopPct * p.min_reward_risk, horizonBars: Math.round(p.max_hold_hours) } : null;
      },
    };
  }
  const p: PerpsParams = readPerpsParams({ ...PERPS_DEFAULTS, ...(raw ?? {}) });
  return {
    params: p,
    side: "long",
    variants: (pair, bars) => ({
      [`ATR stop ${p.atr_stop_mult}x`]: simulatePerps(pair, bars, p),
      [`ATR stop ${(p.atr_stop_mult * 0.75).toFixed(2)}x`]: simulatePerps(pair, bars, { ...p, atr_stop_mult: p.atr_stop_mult * 0.75 }),
      [`ATR stop ${(p.atr_stop_mult * 1.5).toFixed(2)}x`]: simulatePerps(pair, bars, { ...p, atr_stop_mult: p.atr_stop_mult * 1.5 }),
    }),
    exits: (bars) => {
      const a = atr(bars.slice(-(p.atr_period * 4)), p.atr_period);
      const close = bars.at(-1)?.c;
      if (a === null || !close) return null;
      const stopPct = ((a * p.atr_stop_mult) / close) * 100;
      const targetPct = ((a * Math.max(p.atr_target_mult, p.atr_stop_mult)) / close) * 100;
      return { stopPct, targetPct, horizonBars: Math.round(p.max_hold_hours) };
    },
  };
}

async function gammaRegimeLookup(): Promise<((pair: string, t: number) => string | null) | undefined> {
  const d = await db();
  const { data } = await d.from("dealer_gamma_snapshots").select("currency,observed_at,method").order("observed_at", { ascending: true }).limit(20_000);
  const by: Record<string, { t: number; regime: string }[]> = {};
  for (const r of data ?? []) {
    const regime = ((r.method ?? {}) as Record<string, unknown>)["regime"];
    if (typeof regime !== "string") continue;
    (by[r.currency] ??= []).push({ t: Date.parse(r.observed_at), regime });
  }
  if (Object.keys(by).length === 0) return undefined;
  return (pair, t) => {
    const cur = pair.startsWith("XBT") || pair.includes("BTC") ? "BTC" : pair.startsWith("ETH") || pair.includes("ETH") ? "ETH" : null;
    if (!cur) return null;
    const xs = by[cur] ?? [];
    let best: { t: number; regime: string } | null = null;
    for (const x of xs) {
      if (x.t > t) break;
      best = x;
    }
    // Only a snapshot stored within the hour before the entry counts.
    return best && t - best.t <= 3_600_000 ? `${best.regime} gamma` : null;
  };
}

/** Computes (or reads the stored) report. Never throws for missing history: the report says what is missing. */
export async function probabilityFor(kind: ProbabilityKind, raw?: Record<string, unknown>, now = Date.now(), feeRate: number = DEFAULT_TAKER_RATE): Promise<ProbabilityReport> {
  const d = await db();
  const plan = kind === "hedge_point_flow" ? null : planFor(kind, raw, feeRate);
  const params = plan?.params ?? raw ?? {};
  const scope = `${kind}:crypto:1h`;
  // A holder's own fee tier is part of the cache key; the published estimate keeps the old key.
  const params_hash = feeRate === DEFAULT_TAKER_RATE ? hashParams(params) : hashParams({ params, feeRate });
  const { data: cached } = await d.from("backtests").select("result,computed_at").eq("kind", "probability").eq("scope", scope).eq("params_hash", params_hash).maybeSingle();
  if (cached && now - Date.parse(cached.computed_at) < STALE_MS) return cached.result as unknown as ProbabilityReport;

  const notes: string[] = [
    "A statistical model of past behaviour, not a forecast and not a guarantee. Every figure shows its sample size.",
    `Fees: ${(feeRate * 100).toFixed(2)}% per side${feeRate === DEFAULT_TAKER_RATE ? " (published estimate)" : " (your Kraken fee tier)"}.`,
  ];
  const histories: { pair: string; bars: Candle[] }[] = [];
  for (const a of ["BTC", "ETH", "SOL"] as const) histories.push(await hourlyHistory(a));
  const history = histories.map((h) => ({
    pair: h.pair,
    source: h.pair.startsWith("CB:") ? "Coinbase hourly" : "Kraken hourly (published OHLCVT history + live OHLC)",
    candles: h.bars.length,
    from: h.bars[0]?.t ?? null,
    to: h.bars.at(-1)?.t ?? null,
  }));

  let base: TradeLike[] = [];
  let variants: Record<string, TradeLike[]> = {};
  if (plan) {
    for (const h of histories) {
      if (h.bars.length < 200) continue;
      const v = plan.variants(h.pair, h.bars);
      for (const [name, trades] of Object.entries(v)) (variants[name] ??= []).push(...trades);
    }
    base = variants[Object.keys(variants)[0] ?? ""] ?? [];
  } else {
    const { hedgeTradesFor } = await import("@/lib/hedge-point-backtest.server");
    const r = await hedgeTradesFor("flow", now);
    base = r.trades;
    variants = { default: r.trades };
    notes.push(r.note);
  }

  const from = Math.min(...histories.map((h) => h.bars[0]?.t ?? Infinity));
  const to = Math.max(...histories.map((h) => h.bars.at(-1)?.t ?? 0));
  const wf =
    plan && Number.isFinite(from) && to - from > 2 * 365 * 86_400_000
      ? walkForward(variants, { trainDays: 365, testDays: 90, fromMs: from, toMs: to })
      : null;
  if (!wf) notes.push(plan ? "Walk-forward needs more than two years of history." : "Walk-forward needs parameter variants; the Hedge Point runs at its saved settings only.");

  const btc = histories[0]!.bars;
  const daily: number[] = [];
  for (let i = 0; i < btc.length; i += 24) daily.push(btc[i]!.c);
  const mc = monteCarlo(base, { startEquityUsd: MC_START_EQUITY_USD, floorUsd: MC_FLOOR_USD, resamples: 5000, seed: 7, dailyCloses: daily });
  notes.push(`Monte Carlo: 5,000 block-bootstrap resamples of the ${base.length.toLocaleString()} backtest trades on a nominal $${MC_START_EQUITY_USD} account with a $${MC_FLOOR_USD} minimum balance; the price-return bootstrap uses BTC daily closes.`);

  const byPair: Record<string, Candle[]> = Object.fromEntries(histories.map((h) => [h.pair, h.bars]));
  const regimes = regimeSplit(base, byPair, await gammaRegimeLookup());
  if (!regimes.gamma) notes.push("Gamma regime: no dealer-gamma snapshot was stored during these trades (BTC and ETH only, stored from Oct 2026).");

  const analogueRows: ProbabilityReport["analogues"][number][] = [];
  for (const h of histories) {
    const ex = plan?.exits(h.bars) ?? (() => {
      const a = atr(h.bars.slice(-56), 14);
      const c = h.bars.at(-1)?.c;
      return a && c ? { stopPct: (a / c) * 100, targetPct: (2 * a) / c * 100, horizonBars: 24 } : null;
    })();
    if (!ex) continue;
    const side = plan?.side ?? "long";
    analogueRows.push({ pair: h.pair, ...ex, side, ...analogues(h.bars, { horizonBars: Math.max(1, ex.horizonBars), stopPct: ex.stopPct, targetPct: ex.targetPct, side, maxCandidates: 60_000 }) });
  }
  notes.push("Analogues: the 20 most similar past 48-hour windows (z-scored hourly returns, RSI and distance from the 24-hour mean) from the last ~7 years, each replaying today's stop and target.");

  const report: ProbabilityReport = {
    kind,
    computedAt: new Date(now).toISOString(),
    history,
    backtest: { ...tradeStats(base), fromMs: base.length ? Math.min(...base.map((t) => t.openedAt)) : null, toMs: base.length ? Math.max(...base.map((t) => t.closedAt)) : null },
    walkForward: wf,
    monteCarlo: mc,
    regimes,
    analogues: analogueRows,
    notes,
  };
  await d.from("backtests").upsert(
    { kind: "probability", scope, params_hash, params: params as never, result: report as never, candles_from: Number.isFinite(from) ? new Date(from).toISOString() : null, candles_to: to ? new Date(to).toISOString() : null, computed_at: report.computedAt },
    { onConflict: "kind,scope,params_hash" },
  );
  return report;
}

/** Analogue P(TP before SL) for one asset's current setup, cached 15 minutes per (asset, stop, target, side). */
const analogueCache = new Map<string, { at: number; value: AnalogueResult }>();
export async function analogueSignal(asset: string, stopPct: number, targetPct: number, horizonBars: number, side: "long" | "short" = "long", now = Date.now()): Promise<AnalogueResult | null> {
  const a = (asset === "XBT" ? "BTC" : asset) as "BTC" | "ETH" | "SOL";
  if (!["BTC", "ETH", "SOL"].includes(a) || !(stopPct > 0) || !(targetPct > 0)) return null;
  const key = `${a}:${stopPct}:${targetPct}:${horizonBars}:${side}`;
  const hit = analogueCache.get(key);
  if (hit && now - hit.at < 15 * 60_000) return hit.value;
  const h = await hourlyHistory(a);
  const value = analogues(h.bars, { horizonBars, stopPct, targetPct, side, maxCandidates: 60_000 });
  analogueCache.set(key, { at: now, value });
  return value;
}
