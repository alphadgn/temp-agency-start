/**
 * One-off founder review (2026-10-31): BACKTEST ONLY. Changes no strategy,
 * setting or live parameter; writes only `backtests` rows (kind
 * "strategy_compare", scope "founder-review-2026-10-31-...").
 *
 * Data: Kraken 1-minute trade bars from `flow_bars`, exported per pair with
 *   \copy (select (extract(epoch from open_time)*1000)::bigint, open, high, low, close,
 *     buy_notional, sell_notional, buy_volume, sell_volume, trades, coalesce(large_notional::text,'')
 *     from public.flow_bars where pair='XBT/USDC' order by open_time) to '<dir>/XBT.csv' csv
 * Run: bun scripts/founder-review-backtest.ts <dir> [--dry]
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

import {
  aggregate,
  equityDaily,
  hedgeCandidates,
  monteCarloOf,
  pullbackCandidates,
  reentryCandidates,
  reportOf,
  runConfig,
  walkForwardSplit,
  type Candidate,
  type ConfigTrade,
  type ExitConfig,
  type PairBars,
} from "../src/domain/exit-config-backtest";
import { DEFAULT_TAKER_RATE } from "../src/domain/fees";
import { hedgeDefaults } from "../src/domain/hedge-point";
import { fillGaps, MINUTE_MS, type FlowBar } from "../src/domain/order-flow";
import { walkForward } from "../src/domain/probability";
import { readPullbackParams } from "../src/domain/pullback";
import { entryLogicOf, rsiBuyBelowOf, spotEdgeFloorPoints, spotEntryOf, spotIndicatorsOf, type StrategyRule } from "../src/domain/strategy";

const DIR = process.argv[2] ?? "/tmp/fr";
const DRY = process.argv.includes("--dry");
const LABEL = "founder-review-2026-10-31";
const REENTRY_ID = "affa77c3-53de-4894-9fca-6e06de39460e";
const PULLBACK_ID = "5496ec01-b64b-4ba3-8435-0b1f17da2c2f";
const TAKER = 0.008;
const MAKER = 0.004;
const SLIP_BPS = 25;
const DAY = 86_400_000;
const PAIRS = [
  { pair: "XBT/USDC", file: "XBT", kraken: "XBTUSDC", asset: "BTC" },
  { pair: "ETH/USDC", file: "ETH", kraken: "ETHUSDC", asset: "ETH" },
  { pair: "SOL/USDC", file: "SOL", kraken: "SOLUSDC", asset: "SOL" },
] as const;

const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

interface Cols { t: Float64Array; o: Float64Array; h: Float64Array; l: Float64Array; c: Float64Array; v: Float64Array; bn: Float64Array; sn: Float64Array; bv: Float64Array; sv: Float64Array; n: Float64Array; large: (number | null)[] }

function load(file: string): Cols {
  const lines = readFileSync(`${DIR}/${file}.csv`, "utf8").split("\n").filter((x) => x.length > 0);
  const N = lines.length;
  const mk = () => new Float64Array(N);
  const c: Cols = { t: mk(), o: mk(), h: mk(), l: mk(), c: mk(), v: mk(), bn: mk(), sn: mk(), bv: mk(), sv: mk(), n: mk(), large: new Array(N) };
  for (let i = 0; i < N; i++) {
    const f = lines[i]!.split(",");
    c.t[i] = Number(f[0]); c.o[i] = Number(f[1]); c.h[i] = Number(f[2]); c.l[i] = Number(f[3]); c.c[i] = Number(f[4]);
    c.bn[i] = Number(f[5]); c.sn[i] = Number(f[6]); c.bv[i] = Number(f[7]); c.sv[i] = Number(f[8]); c.n[i] = Number(f[9]);
    c.v[i] = c.bv[i]! + c.sv[i]!;
    c.large[i] = f[10] === "" || f[10] === undefined ? null : Number(f[10]);
  }
  return c;
}

function flowSlice(c: Cols, from: number, to: number): FlowBar[] {
  const out: FlowBar[] = [];
  let i = 0, hi = c.t.length;
  { let lo = 0; while (lo < hi) { const m = (lo + hi) >>> 1; if (c.t[m]! < from) lo = m + 1; else hi = m; } i = lo; }
  for (; i < c.t.length && c.t[i]! < to; i++) {
    const L = c.large[i];
    out.push({ t: c.t[i]!, o: c.o[i]!, h: c.h[i]!, l: c.l[i]!, c: c.c[i]!, buyNotional: c.bn[i]!, sellNotional: c.sn[i]!, buyVolume: c.bv[i]!, sellVolume: c.sv[i]!, trades: c.n[i]!, ...(L === null || L === undefined ? {} : { largeNotional: L }) });
  }
  return fillGaps(out);
}

const nextMonth = (t: number) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };
const monthStart = (t: number) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };
const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());
const dayIso = (t: number) => new Date(t).toISOString().slice(0, 10);

function hashParams(v: unknown): string {
  const s = JSON.stringify(v);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}

async function main() {
  const url = process.env["SUPABASE_URL"]!;
  const key = process.env["SUPABASE_SERVICE_ROLE_KEY"]!;
  const db = createClient(url, key, { auth: { persistSession: false } });

  // The founder's saved strategies, read (never written).
  const { data: strategies, error } = await db.from("strategies").select("id,name,kind,params,armed").in("id", [REENTRY_ID, PULLBACK_ID]);
  if (error) throw new Error(error.message);
  const reentry = strategies!.find((s) => s.id === REENTRY_ID)!;
  const pullbackRow = strategies!.find((s) => s.id === PULLBACK_ID)!;
  const reRules = ((reentry.params as { rules: StrategyRule[] }).rules);
  const pbParams = readPullbackParams((pullbackRow.params as { pullback?: unknown }).pullback);
  const hedgeParams = hedgeDefaults("flow", "kraken");

  // Kraken's minimums today (public AssetPairs).
  const ap = (await (await fetch("https://api.kraken.com/0/public/AssetPairs?pair=XBTUSDC,ETHUSDC,SOLUSDC")).json()) as { result: Record<string, { altname: string; ordermin: string; costmin?: string }> };
  const mins = new Map(Object.values(ap.result).map((v) => [v.altname, { orderMin: Number(v.ordermin), costMin: v.costmin ? Number(v.costmin) : null }]));

  const bars = new Map<string, PairBars>();
  const cands: Record<"reentry" | "pullback" | "hedge", Candidate[]> = { reentry: [], pullback: [], hedge: [] };
  const coverage: { pair: string; resolution: string; from: string; to: string; bars: number }[] = [];
  let fromAll = Infinity, toAll = 0;

  for (const p of PAIRS) {
    log("loading", p.pair);
    const c = load(p.file);
    const m = mins.get(p.kraken)!;
    bars.set(p.pair, { pair: p.pair, t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, orderMin: m.orderMin, costMin: m.costMin, barMs: MINUTE_MS });
    const from = c.t[0]!, to = c.t[c.t.length - 1]! + MINUTE_MS;
    fromAll = Math.min(fromAll, from); toAll = Math.max(toAll, to);
    coverage.push({ pair: p.pair, resolution: "1m (Kraken trades, 1-minute bars)", from: iso(from)!, to: iso(to)!, bars: c.t.length });

    // Re-entry: its own rule for this asset, on closed hourly bars.
    const rule = reRules.find((r) => r.asset === p.asset);
    if (rule) {
      const ind = spotIndicatorsOf(rule);
      const hourly = aggregate(c, ind.intervalMinutes);
      const rc = reentryCandidates(p.pair, hourly, { floorPoints: spotEdgeFloorPoints(rule), meanBars: ind.meanBars, rsiPeriod: ind.rsiPeriod, rsiBuyBelow: rsiBuyBelowOf(rule), spotEntry: spotEntryOf(rule), logic: entryLogicOf(rule) });
      cands.reentry.push(...rc);
      log(p.pair, "re-entry candidates", rc.length);
    }
    // Pullback: its saved timeframe, the live checklist.
    if (pbParams.assets.includes(p.asset as "BTC")) {
      const intraday = aggregate(c, pbParams.timeframe_minutes);
      const daily = aggregate(c, 1440);
      const pc = pullbackCandidates(p.pair, intraday, daily, pbParams, DEFAULT_TAKER_RATE);
      cands.pullback.push(...pc);
      log(p.pair, "pullback candidates", pc.length);
    }
    // Hedge Point (Order-flow): month by month with a 2-day warm-up, as the stored Hedge backtest does.
    if (hedgeParams.assets.includes(p.asset as "BTC")) {
      let n = 0;
      for (let ms = monthStart(from); ms < to; ms = nextMonth(ms)) {
        const fb = flowSlice(c, ms - 2 * DAY, Math.min(nextMonth(ms), to));
        if (fb.length < hedgeParams.min_bars + 2) continue;
        const hc = hedgeCandidates(p.pair, fb, hedgeParams, ms).filter((x) => x.t < nextMonth(ms));
        cands.hedge.push(...hc);
        n += hc.length;
      }
      log(p.pair, "hedge candidates", n);
    }
  }

  const reRule0 = reRules[0]!;
  const strategiesToRun = [
    { key: "reentry" as const, name: `${reentry.name} (${REENTRY_ID.slice(0, 8)}, armed)`, dailyCap: reRule0.daily_cap_usd, cooldownMs: 0, entryNote: `Live Re-entry rule: closed ${spotIndicatorsOf(reRule0).intervalMinutes}-minute bars, mean of the last ${spotIndicatorsOf(reRule0).meanBars} closes, ${spotEntryOf(reRule0)} at ${spotEdgeFloorPoints(reRule0)}% or RSI(${spotIndicatorsOf(reRule0).rsiPeriod}) <= ${rsiBuyBelowOf(reRule0)} (${entryLogicOf(reRule0)}); daily cap $${reRule0.daily_cap_usd} as saved.` },
    { key: "pullback" as const, name: `${pullbackRow.name} (${PULLBACK_ID.slice(0, 8)}, saved, not armed)`, dailyCap: null, cooldownMs: 0, entryNote: `Live Perfect Pullback checklist (Range, Uptrend, Confirmation) on closed ${pbParams.timeframe_minutes}-minute bars (last 200) and closed daily candles; min R:R ${pbParams.min_reward_risk} at the published ${(DEFAULT_TAKER_RATE * 100).toFixed(2)}% fee the live checklist uses. Its own stop, trims, topping-tail and max-hold exits are replaced by the configuration's exits.` },
    { key: "hedge" as const, name: "Hedge Point, Order-flow version (house defaults: the founder has no saved Hedge Point strategy)", dailyCap: null, cooldownMs: (hedgeParams.cooldown_bars + 1) * MINUTE_MS, entryNote: `Live Hedge Point state machine and entry plan on 1-minute Kraken aggressor bars, long only (Kraken spot), ${hedgeParams.cooldown_bars}-bar cooldown after each close. Its own structure stop, R targets and max hold are replaced by the configuration's exits.` },
  ];

  const variants: { group: "current" | "proposed"; tag: string; cfg: ExitConfig }[] = [];
  for (const stake of [4, 6]) for (const tp of ["taker", "maker"] as const) variants.push({ group: "current", tag: `stake${stake}-tp-${tp}`, cfg: { stakeUsd: stake, takeProfitPct: 3, stopLossPct: 3.5, trailingStopPct: 3.5, tpFill: tp, takerFee: TAKER, makerFee: MAKER, slippageBps: SLIP_BPS } });
  for (const tp of ["taker", "maker"] as const) variants.push({ group: "proposed", tag: `stake6-tp-${tp}`, cfg: { stakeUsd: 6, takeProfitPct: 7.5, stopLossPct: 2, trailingStopPct: 2, tpFill: tp, takerFee: TAKER, makerFee: MAKER, slippageBps: SLIP_BPS } });

  const assumptions = [
    "BACKTEST, not a trading record and not a forecast. Nothing was applied to any live strategy or setting.",
    "Prices: Kraken 1-minute bars built from every Kraken trade, for every date covered (checked equal to the stored hourly candles; quiet stretches of up to 13 hours had no trades at all).",
    "Entries are decided on closed bars only and fill at the open of the next 1-minute bar with trades, plus 25 bps slippage.",
    "Fees: the founder's Kraken tier, 0.80% taker on the entry and on stop and trailing exits (plus 25 bps slippage); the take-profit is run as a taker (0.80% + 25 bps) and as a maker limit (0.40%, no slippage).",
    "Stops and targets are % of the trade amount from the fill price. A bar touching both a stop and the target counts as the stop. The trailing stop moves only on highs of completed 1-minute bars.",
    "Minimums: Kraken's current ordermin per pair at the price at the time, with the live buffer (fee + 10%); Kraken does not publish its historical minimums, so today's base-unit minimums are used for every date.",
    "One open position per pair. A position still open when the data ends is not counted (listed as open at end).",
    "Monte Carlo: 5,000 block-bootstrap resamples of each run's trades over 90 days at the run's historical trade rate; P(loss) = share of paths ending below the start.",
    "Walk-forward: nothing is fitted here, so the first 365 days are in-sample and every later 90-day window is out-of-sample.",
  ];

  const results: { label: string; id: string | null; strategy: string; group: string; tag: string; summary: ReturnType<typeof reportOf>; oos: ReturnType<typeof reportOf>; pLoss90: number | null; skippedMinimum: number; skippedDailyCap: number; openAtEnd: number }[] = [];
  const tradesBy = new Map<string, ConfigTrade[]>();

  async function save(label: string, params: Record<string, unknown>, result: Record<string, unknown>, from: number, to: number): Promise<string | null> {
    if (DRY) return null;
    const row = { kind: "strategy_compare", scope: label, params_hash: hashParams(params), params: params as never, result: result as never, candles_from: iso(from), candles_to: iso(to), computed_at: new Date().toISOString() };
    const { data, error: e } = await db.from("backtests").upsert(row, { onConflict: "kind,scope,params_hash" }).select("id").single();
    if (e) throw new Error(`${label}: ${e.message}`);
    return data.id as string;
  }

  for (const s of strategiesToRun) {
    for (const v of variants) {
      const r = runConfig({ bars, candidates: cands[s.key], cfg: v.cfg, dailyCapUsd: s.dailyCap, cooldownMs: s.cooldownMs });
      tradesBy.set(`${s.key}|${v.group}|${v.tag}`, r.trades);
    }
  }

  const strategyRows = [...strategiesToRun.map((s) => ({ key: s.key as string, name: s.name, entryNote: s.entryNote, dailyCap: s.dailyCap })), { key: "combined", name: "Combined: the three strategies added together (each replayed on its own; live allows one armed strategy)", entryNote: "Sum of the three per-strategy runs for the same configuration.", dailyCap: null }];

  for (const s of strategyRows) {
    for (const v of variants) {
      const trades = s.key === "combined"
        ? strategiesToRun.flatMap((x) => tradesBy.get(`${x.key}|${v.group}|${v.tag}`)!).sort((a, b) => a.closedAt - b.closedAt)
        : tradesBy.get(`${s.key}|${v.group}|${v.tag}`)!;
      const skips = s.key === "combined" ? null : runConfig({ bars, candidates: cands[s.key as "reentry"], cfg: v.cfg, dailyCapUsd: s.dailyCap, cooldownMs: s.key === "hedge" ? (hedgeParams.cooldown_bars + 1) * MINUTE_MS : 0 });
      const sumSkips = s.key === "combined"
        ? strategiesToRun.reduce((a, x) => { const rr = runConfig({ bars, candidates: cands[x.key], cfg: v.cfg, dailyCapUsd: x.dailyCap, cooldownMs: x.cooldownMs }); return { min: a.min + rr.skippedMinimum, cap: a.cap + rr.skippedDailyCap, open: a.open + rr.openAtEnd, busy: a.busy + rr.skippedBusy, n: a.n + rr.candidates }; }, { min: 0, cap: 0, open: 0, busy: 0, n: 0 })
        : { min: skips!.skippedMinimum, cap: skips!.skippedDailyCap, open: skips!.openAtEnd, busy: skips!.skippedBusy, n: skips!.candidates };
      const summary = reportOf(trades);
      const wf = walkForwardSplit(trades, fromAll, toAll);
      const mc = monteCarloOf(trades);
      const byPair = Object.fromEntries(PAIRS.map((p) => [p.pair, reportOf(trades.filter((t) => t.pair === p.pair))]));
      let selection: unknown = null;
      if (v.group === "proposed") {
        const tp = v.cfg.tpFill;
        const pick = (g: string, tag: string) => s.key === "combined" ? strategiesToRun.flatMap((x) => tradesBy.get(`${x.key}|${g}|${tag}`)!) : tradesBy.get(`${s.key}|${g}|${tag}`)!;
        const w = walkForward({ current: pick("current", `stake6-tp-${tp}`), proposed: pick("proposed", `stake6-tp-${tp}`) }, { trainDays: 365, testDays: 90, fromMs: fromAll, toMs: toAll });
        selection = { note: "Existing walk-forward selector: each 90-day test window uses whichever of current ($6) and proposed had the better expectancy over the prior 365 days.", inSample: w.inSample, outOfSample: w.outOfSample, chosen: w.windows.map((x) => ({ testFrom: dayIso(x.testFrom), chosen: x.chosen, testTrades: x.testTrades })) };
      }
      const label = `${LABEL}-${v.group}-${s.key === "hedge" ? "hedge-flow" : s.key}-${v.tag}`;
      const params = { review: LABEL, group: v.group, strategy: s.key, strategyName: s.name, config: v.cfg, dailyCapUsd: s.dailyCap, pairs: PAIRS.map((p) => p.pair), entryRule: s.entryNote };
      const result = {
        label,
        summary,
        out_of_sample: wf.outOfSample,
        in_sample: wf.inSample,
        walk_forward_windows: wf.windows,
        selection_walk_forward: selection,
        monte_carlo: { resamples: mc.resamples, sampleTrades: mc.sampleTrades, tradesPerDay: mc.tradesPerDay, pLoss90: mc.pLoss90, pLoss30: mc.pLoss30, maxDrawdown: mc.maxDrawdown },
        by_pair: byPair,
        skipped: { below_minimum: sumSkips.min, daily_cap: sumSkips.cap, pair_busy: sumSkips.busy, candidates: sumSkips.n },
        open_at_end: sumSkips.open,
        date_range: { from: iso(fromAll), to: iso(toAll) },
        data_coverage: coverage,
        equity_daily: equityDaily(trades, fromAll, toAll),
        assumptions,
      };
      const id = await save(label, params, result, fromAll, toAll);
      results.push({ label, id, strategy: s.key, group: v.group, tag: v.tag, summary, oos: wf.outOfSample, pLoss90: mc.pLoss90, skippedMinimum: sumSkips.min, skippedDailyCap: sumSkips.cap, openAtEnd: sumSkips.open });
      log("saved", label, id, summary.trades, summary.netPnlUsd);
    }
  }
  console.log("RESULTS_JSON " + JSON.stringify({ coverage, from: iso(fromAll), to: iso(toAll), results }));
}

main().catch((e) => { console.error(e); process.exit(1); });
