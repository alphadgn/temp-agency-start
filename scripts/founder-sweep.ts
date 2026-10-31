/**
 * Founder exit and fee sweep (2026-10-31): BACKTEST ONLY. Changes no strategy,
 * setting or live parameter; writes only `backtests` rows (kind
 * "strategy_compare", scope "founder-sweep-2026-10-31-...").
 *
 * Same data, fees and realism as scripts/founder-review-backtest.ts, with the
 * grid, maker realism, walk-forward picker and profitability gate in
 * src/domain/exit-sweep.ts.
 *
 * Run: bun scripts/founder-sweep.ts <dir-with-XBT/ETH/SOL.csv> [--dry]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

import { aggregate, equityDaily, hedgeCandidates, pullbackCandidates, reentryCandidates, type ConfigTrade } from "../src/domain/exit-config-backtest";
import {
  configKey, deflatedSharpe, liveSupport, moments, monthBook, monthIndex, monthStartMs, orderLabel, pbo, pickOnTrain,
  profitabilityGate, runSweep, stopLabel, sweepGrid, testWindows, trailLabel, walkForwardPicks, withSignalFeatures,
  TRAIN_MONTHS, type MonthBook, type SweepBars, type SweepCandidate, type SweepConfig, type SweepTrade,
} from "../src/domain/exit-sweep";
import { DEFAULT_TAKER_RATE } from "../src/domain/fees";
import { minimumOrderUsd } from "../src/domain/exit-guard";
import { hedgeDefaults } from "../src/domain/hedge-point";
import { fillGaps, MINUTE_MS, type FlowBar } from "../src/domain/order-flow";
import { monteCarlo } from "../src/domain/probability";
import { readPullbackParams, type PullbackParams } from "../src/domain/pullback";
import { entryLogicOf, rsiBuyBelowOf, spotEdgeFloorPoints, spotEntryOf, spotIndicatorsOf, type StrategyRule } from "../src/domain/strategy";

const DIR = process.argv[2] ?? "/tmp/fr";
const DRY = process.argv.includes("--dry");
const PREFIX = "founder-sweep-2026-10-31-";
const REENTRY_ID = "affa77c3-53de-4894-9fca-6e06de39460e";
const PULLBACK_ID = "5496ec01-b64b-4ba3-8435-0b1f17da2c2f";
const COSTS = { stakeUsd: 6, takerFee: 0.008, makerFee: 0.004, slippageBps: 25 };
const ACCOUNT_USD = 27.94;
const BASE_YEAR = 2020;
const DAY = 86_400_000;
const PAIRS = [
  { pair: "XBT/USDC", file: "XBT", kraken: "XBTUSDC", asset: "BTC" },
  { pair: "ETH/USDC", file: "ETH", kraken: "ETHUSDC", asset: "ETH" },
  { pair: "SOL/USDC", file: "SOL", kraken: "SOLUSDC", asset: "SOL" },
] as const;
type StratKey = "reentry" | "pullback" | "hedge";

const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10_000) / 10_000;
const iso = (t: number) => new Date(t).toISOString();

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
  let lo = 0, hi = c.t.length;
  while (lo < hi) { const m = (lo + hi) >>> 1; if (c.t[m]! < from) lo = m + 1; else hi = m; }
  for (let i = lo; i < c.t.length && c.t[i]! < to; i++) {
    const L = c.large[i];
    out.push({ t: c.t[i]!, o: c.o[i]!, h: c.h[i]!, l: c.l[i]!, c: c.c[i]!, buyNotional: c.bn[i]!, sellNotional: c.sn[i]!, buyVolume: c.bv[i]!, sellVolume: c.sv[i]!, trades: c.n[i]!, ...(L === null || L === undefined ? {} : { largeNotional: L }) });
  }
  return fillGaps(out);
}
const nextMonth = (t: number) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };
const monthStart = (t: number) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };

function hashParams(v: unknown): string {
  const s = JSON.stringify(v);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}

interface Metrics { trades: number; netPnlUsd: number; profitFactor: number | null; winRate: number | null; expectancyUsd: number | null; maxDrawdownUsd: number }
function metricsOf(trades: readonly SweepTrade[]): Metrics {
  const s = [...trades].sort((a, b) => a.closedAt - b.closedAt);
  let eq = 0, peak = 0, dd = 0, gw = 0, gl = 0, w = 0;
  for (const t of s) { eq += t.pnlUsd; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); if (t.pnlUsd > 0) { gw += t.pnlUsd; w++; } else gl -= t.pnlUsd; }
  const n = s.length;
  return { trades: n, netPnlUsd: r2(eq), profitFactor: gl > 0 ? r2(gw / gl) : gw > 0 ? 99 : null, winRate: n ? r4(w / n) : null, expectancyUsd: n ? r4(eq / n) : null, maxDrawdownUsd: r2(dd) };
}

interface ConfigResult {
  strategy: StratKey;
  tf: number;
  cfg: SweepConfig;
  key: string;
  trades: SweepTrade[];
  oos: SweepTrade[];
  book: MonthBook;
  oosMetrics: Metrics;
  fullMetrics: Metrics;
  windows: { from: string; to: string; trades: number; netPnlUsd: number }[];
  positiveWindows: number;
  counts: { candidates: number; filled: number; missedEntries: number; makerExitFallbacks: number; skippedMinimum: number; skippedDailyCap: number; skippedBusy: number; skippedNoAtr: number; openAtEnd: number };
  exits: { take_profit: number; fixed_stop: number; trailing_stop: number };
  pLoss90: number | null;
  monteCarlo: unknown;
  gate: ReturnType<typeof profitabilityGate> | null;
}

async function main() {
  const db = createClient(process.env["SUPABASE_URL"]!, process.env["SUPABASE_SERVICE_ROLE_KEY"]!, { auth: { persistSession: false } });
  const { data: strategies, error } = await db.from("strategies").select("id,name,kind,params,armed").in("id", [REENTRY_ID, PULLBACK_ID]);
  if (error) throw new Error(error.message);
  const reentry = strategies!.find((s) => s.id === REENTRY_ID)!;
  const pullbackRow = strategies!.find((s) => s.id === PULLBACK_ID)!;
  const reRules = (reentry.params as { rules: StrategyRule[] }).rules;
  const pbParams = readPullbackParams((pullbackRow.params as { pullback?: unknown }).pullback);
  const hedgeParams = hedgeDefaults("flow", "kraken");

  const ap = (await (await fetch("https://api.kraken.com/0/public/AssetPairs?pair=XBTUSDC,ETHUSDC,SOLUSDC")).json()) as { result: Record<string, { altname: string; ordermin: string; costmin?: string; tick_size?: string; pair_decimals: number }> };
  const meta = new Map(Object.values(ap.result).map((v) => [v.altname, { orderMin: Number(v.ordermin), costMin: v.costmin ? Number(v.costmin) : null, tick: v.tick_size ? Number(v.tick_size) : 10 ** -v.pair_decimals }]));

  let MIN_STAKE = 0;
  const TF: Record<StratKey, number[]> = { reentry: [spotIndicatorsOf(reRules[0]!).intervalMinutes, 240, 1440], pullback: [pbParams.timeframe_minutes, 240, 1440], hedge: [1] };
  const bars = new Map<string, SweepBars>();
  const cands = new Map<string, SweepCandidate[]>(); // `${strategy}|${tf}`
  const push = (k: string, xs: SweepCandidate[]) => cands.set(k, [...(cands.get(k) ?? []), ...xs]);
  let fromAll = Infinity, toAll = 0;
  const coverage: { pair: string; from: string; to: string; bars: number; tick: number; orderMin: number }[] = [];

  for (const p of PAIRS) {
    log("loading", p.pair);
    const c = load(p.file);
    const m = meta.get(p.kraken)!;
    bars.set(p.pair, { pair: p.pair, t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, orderMin: m.orderMin, costMin: m.costMin, barMs: MINUTE_MS, tick: m.tick });
    const from = c.t[0]!, to = c.t[c.t.length - 1]! + MINUTE_MS;
    fromAll = Math.min(fromAll, from); toAll = Math.max(toAll, to);
    coverage.push({ pair: p.pair, from: iso(from), to: iso(to), bars: c.t.length, tick: m.tick, orderMin: m.orderMin });
    const daily = aggregate(c, 1440);
    MIN_STAKE = Math.max(MIN_STAKE, minimumOrderUsd({ orderMin: m.orderMin, costMin: m.costMin, price: c.c[c.c.length - 1]!, usdRate: 1, feeRate: COSTS.takerFee }) ?? 0);

    const rule = reRules.find((r) => r.asset === p.asset);
    if (rule) {
      const ind = spotIndicatorsOf(rule);
      for (const tf of TF.reentry) {
        const sig = tf === 1440 ? daily : aggregate(c, tf);
        const rc = reentryCandidates(p.pair, sig, { floorPoints: spotEdgeFloorPoints(rule), meanBars: ind.meanBars, rsiPeriod: ind.rsiPeriod, rsiBuyBelow: rsiBuyBelowOf(rule), spotEntry: spotEntryOf(rule), logic: entryLogicOf(rule), barMs: tf * MINUTE_MS });
        const fx = withSignalFeatures(p.pair, rc.map((x) => x.t), sig, tf * MINUTE_MS);
        push(`reentry|${tf}`, fx);
        log(p.pair, "reentry", tf, "candidates", fx.length);
      }
    }
    if (pbParams.assets.includes(p.asset as "BTC")) {
      for (const tf of TF.pullback) {
        const sig = tf === 1440 ? daily : aggregate(c, tf);
        const params = { ...pbParams, timeframe_minutes: tf } as unknown as PullbackParams;
        const pc = pullbackCandidates(p.pair, sig, daily, params, DEFAULT_TAKER_RATE);
        const fx = withSignalFeatures(p.pair, pc.map((x) => x.t), sig, tf * MINUTE_MS);
        push(`pullback|${tf}`, fx);
        log(p.pair, "pullback", tf, "candidates", fx.length);
      }
    }
    if (hedgeParams.assets.includes(p.asset as "BTC")) {
      const decisions: number[] = [];
      for (let ms = monthStart(from); ms < to; ms = nextMonth(ms)) {
        const fb = flowSlice(c, ms - 2 * DAY, Math.min(nextMonth(ms), to));
        if (fb.length < hedgeParams.min_bars + 2) continue;
        for (const x of hedgeCandidates(p.pair, fb, hedgeParams, ms)) if (x.t < nextMonth(ms)) decisions.push(x.t);
      }
      const sig = aggregate(c, 1);
      const fx = withSignalFeatures(p.pair, decisions, sig, MINUTE_MS);
      push("hedge|1", fx);
      log(p.pair, "hedge", 1, "candidates", fx.length);
    }
  }
  for (const [k, v] of cands) cands.set(k, v.sort((a, b) => a.t - b.t));

  const months = monthIndex(toAll - 1, BASE_YEAR) + 1;
  const oosStart = monthStartMs(TRAIN_MONTHS, BASE_YEAR);
  const tw = testWindows(months);
  const grid = sweepGrid();
  log("grid per strategy-timeframe", grid.length, "months", months, "windows", tw.length);

  const all: ConfigResult[] = [];
  const dailyCap: Record<StratKey, number | null> = { reentry: reRules[0]!.daily_cap_usd, pullback: null, hedge: null };
  const cooldown: Record<StratKey, number> = { reentry: 0, pullback: 0, hedge: (hedgeParams.cooldown_bars + 1) * MINUTE_MS };
  for (const s of ["reentry", "pullback", "hedge"] as StratKey[]) {
    for (const tf of TF[s]) {
      const cs = cands.get(`${s}|${tf}`) ?? [];
      const t0 = Date.now();
      for (const cfg of grid) {
        const r = runSweep({ bars, candidates: cs, cfg, costs: COSTS, dailyCapUsd: dailyCap[s], cooldownMs: cooldown[s] });
        const oos = r.trades.filter((t) => t.openedAt >= oosStart);
        const book = monthBook(r.trades, months, BASE_YEAR);
        const windows = tw.map((w) => {
          let n = 0, net = 0;
          for (let m = w.from; m < w.to; m++) { n += book.n[m]!; net += book.pnl[m]!; }
          return { from: iso(monthStartMs(w.from, BASE_YEAR)).slice(0, 10), to: iso(Math.min(monthStartMs(w.to, BASE_YEAR), toAll)).slice(0, 10), trades: n, netPnlUsd: r2(net) };
        });
        const exits = { take_profit: 0, fixed_stop: 0, trailing_stop: 0 };
        for (const t of oos) exits[t.reason]++;
        all.push({
          strategy: s, tf, cfg, key: configKey(cfg), trades: r.trades, oos, book,
          oosMetrics: metricsOf(oos), fullMetrics: metricsOf(r.trades), windows,
          positiveWindows: windows.filter((w) => w.netPnlUsd > 0).length,
          counts: { candidates: r.candidates, filled: r.trades.length + r.openAtEnd, missedEntries: r.missedEntries, makerExitFallbacks: r.makerExitFallbacks, skippedMinimum: r.skippedMinimum, skippedDailyCap: r.skippedDailyCap, skippedBusy: r.skippedBusy, skippedNoAtr: r.skippedNoAtr, openAtEnd: r.openAtEnd },
          exits, pLoss90: null, monteCarlo: null, gate: null,
        });
      }
      log("swept", s, tf, "candidates", cs.length, "in", ((Date.now() - t0) / 1000).toFixed(1), "s");
    }
  }

  // Monte Carlo (5,000 runs) for every configuration that could still pass, and for the best by out-of-sample net.
  const byNet = [...all].sort((a, b) => b.oosMetrics.netPnlUsd - a.oosMetrics.netPnlUsd);
  const mcSet = new Set<ConfigResult>([...byNet.slice(0, 60), ...all.filter((r) => r.oosMetrics.netPnlUsd > 0)]);
  for (const s of ["reentry", "pullback", "hedge"] as StratKey[]) for (const r of byNet.filter((x) => x.strategy === s).slice(0, 20)) mcSet.add(r);
  log("monte carlo on", mcSet.size);
  for (const r of mcSet) {
    const mc = monteCarlo(r.oos, { startEquityUsd: 100, floorUsd: 30, resamples: 5000, seed: 7 });
    r.pLoss90 = mc.pLoss90;
    r.monteCarlo = { resamples: mc.resamples, sampleTrades: mc.sampleTrades, tradesPerDay: mc.tradesPerDay, pLoss90: mc.pLoss90, pLoss30: mc.pLoss30, maxDrawdown: mc.maxDrawdown };
  }
  for (const r of all) {
    r.gate = profitabilityGate({ netPnlUsd: r.oosMetrics.netPnlUsd, profitFactor: r.oosMetrics.profitFactor, trades: r.oosMetrics.trades, positiveWindows: r.positiveWindows, windows: tw.length, pLoss90: r.pLoss90, maxDrawdownUsd: r.oosMetrics.maxDrawdownUsd }, ACCOUNT_USD, COSTS.stakeUsd, MIN_STAKE);
  }

  // Walk-forward picker: per strategy, and across all three.
  const pickerOf = (pool: ConfigResult[], name: string) => {
    const books = pool.map((r) => ({ key: `${r.strategy}|${r.tf}|${r.key}`, book: r.book }));
    const idx = new Map(pool.map((r) => [`${r.strategy}|${r.tf}|${r.key}`, r]));
    const picks = walkForwardPicks(books, months);
    const stitched: SweepTrade[] = [];
    const standAside: SweepTrade[] = [];
    const windows = picks.map((p) => {
      const lo = monthStartMs(p.from, BASE_YEAR), hi = monthStartMs(p.to, BASE_YEAR);
      const tr = p.pick ? idx.get(p.pick)!.trades.filter((t) => t.openedAt >= lo && t.openedAt < hi) : [];
      stitched.push(...tr);
      if (p.trainNet !== null && p.trainNet > 0) standAside.push(...tr);
      return { from: iso(lo).slice(0, 10), to: iso(Math.min(hi, toAll)).slice(0, 10), pick: p.pick, trainNetUsd: p.trainNet === null ? null : r2(p.trainNet), trainTrades: p.trainTrades, testTrades: tr.length, testNetUsd: r2(tr.reduce((a, t) => a + t.pnlUsd, 0)) };
    });
    const current = pickOnTrain(books, months - TRAIN_MONTHS, months);
    const m = metricsOf(stitched);
    const mc = monteCarlo(stitched, { startEquityUsd: 100, floorUsd: 30, resamples: 5000, seed: 7 });
    const positive = windows.filter((w) => w.testNetUsd > 0).length;
    const gate = profitabilityGate({ netPnlUsd: m.netPnlUsd, profitFactor: m.profitFactor, trades: m.trades, positiveWindows: positive, windows: windows.length, pLoss90: mc.pLoss90, maxDrawdownUsd: m.maxDrawdownUsd }, ACCOUNT_USD, COSTS.stakeUsd, MIN_STAKE);
    const cur = current ? idx.get(current.key)! : null;
    return {
      name, metrics: m, positiveWindows: positive, windowsCount: windows.length, windows, gate,
      standAside: { note: "Same picker, but it stays out of a test window when even the best train configuration lost money.", metrics: metricsOf(standAside) },
      monteCarlo: { resamples: mc.resamples, pLoss90: mc.pLoss90, pLoss30: mc.pLoss30, maxDrawdown: mc.maxDrawdown },
      currentPick: cur ? { key: current!.key, strategy: cur.strategy, timeframeMinutes: cur.tf, config: cur.cfg, label: describe(cur), trainNetUsd: r2(current!.trainNet), trainTrades: current!.trainTrades, trainFrom: iso(monthStartMs(months - TRAIN_MONTHS, BASE_YEAR)).slice(0, 10) } : null,
      equity: equityDaily(stitched as unknown as ConfigTrade[], oosStart, toAll),
    };
  };
  const describe = (r: ConfigResult) => `${r.tf === 1440 ? "1d" : r.tf >= 60 ? `${r.tf / 60}h` : `${r.tf}m`} · ${orderLabel(r.cfg.order, r.cfg.cancelBars)} · stop ${stopLabel(r.cfg.stop)} · trail ${trailLabel(r.cfg.trail)} · TP ${r.cfg.tpPct === null ? "none" : `${r.cfg.tpPct}%`}`;
  const pickers = {
    reentry: pickerOf(all.filter((r) => r.strategy === "reentry"), "reentry"),
    pullback: pickerOf(all.filter((r) => r.strategy === "pullback"), "pullback"),
    hedge: pickerOf(all.filter((r) => r.strategy === "hedge"), "hedge"),
    all: pickerOf(all, "all"),
  };

  // Multiple testing.
  const oosMonths = Array.from({ length: months - TRAIN_MONTHS }, (_, i) => i + TRAIN_MONTHS);
  const multi = (pool: ConfigResult[]) => {
    const P = pbo(pool.map((r) => r.book.pnl), 12);
    const srs = pool.map((r) => moments(oosMonths.map((m) => r.book.pnl[m]!)).sr ?? NaN);
    const best = [...pool].sort((a, b) => b.oosMetrics.netPnlUsd - a.oosMetrics.netPnlUsd)[0]!;
    const D = deflatedSharpe(oosMonths.map((m) => best.book.pnl[m]!), srs, pool.length);
    return { configurations: pool.length, pbo: P.pbo === null ? null : r4(P.pbo), cscvCombinations: P.combinations, bestKey: `${best.strategy}|${best.tf}|${best.key}`, bestMonthlySharpe: D.sr === null ? null : r4(D.sr), expectedMaxSharpeUnderNull: D.sr0 === null ? null : r4(D.sr0), deflatedSharpe: D.dsr === null ? null : r4(D.dsr) };
  };
  const multiple = { reentry: multi(all.filter((r) => r.strategy === "reentry")), pullback: multi(all.filter((r) => r.strategy === "pullback")), hedge: multi(all.filter((r) => r.strategy === "hedge")), all: multi(all) };

  const assumptions = [
    "BACKTEST, not a trading record and not a forecast. Nothing was applied to any live strategy or setting.",
    "Data: Kraken 1-minute trade bars (BTC and ETH from 2020-01-08, SOL from 2024-12-16) through the end of the export; same files and engine rules as founder-review-2026-10-31.",
    "Fees: 0.80% taker, 0.40% maker (the founder's Kraken tier); 25 bps slippage on every taker fill, none on maker fills.",
    "Taker entries fill at the open of the first 1-minute bar at or after the decision. Maker entries rest a limit at the signal bar's close and fill only if a later 1-minute bar trades at least one tick (0.01) through it within N one-minute bars (N = 1 or 3); otherwise the order is cancelled and counted as a missed fill.",
    "Maker take-profit fills only when price trades one tick through the target. 'Maker everything' posts a sell limit at the stop when a stop triggers; if it is not filled within N one-minute bars the position leaves at market (taker + slippage), counted as a maker exit fallback.",
    "Conservative same-bar handling: a bar that touches both a stop and the target counts as the stop; on the bar a maker entry fills, only a stop can hit and that bar's high never moves the trailing stop; the trailing stop moves only on completed bars.",
    "Stops, trailing stops and targets are % of the trade amount from the fill price (spot, no leverage). ATR stops use Wilder ATR(14) of the signal timeframe at the decision, fixed for the life of the trade. 'Trail only after +1R': the trailing stop switches on once the high reaches entry + the fixed-stop distance, then trails at that distance.",
    "Kraken's current ordermin per pair at each historical price with the live fee + 10% buffer; one position per pair; Re-entry keeps its saved $12 daily cap; Hedge Point keeps its cooldown.",
    "Signal timeframes: Re-entry 1h (saved), 4h and 1d with the same bar counts for its mean and RSI; Pullback 5m (saved), 4h and 1d through the same checklist; Hedge Point only on 1-minute aggressor bars (its order-flow state machine has no 4h or 1d form).",
    "Walk-forward: rolling 12-month train, 3-month test, stepped every 3 months from 2020-01; the first test window starts 2021-01-01. The picker chooses, on train data only, the configuration with the highest train net among those with at least 20 train trades, then is scored on the next test window. Out-of-sample = every test window stitched together. A window with no trades counts as not positive.",
    "Monte Carlo: 5,000 block-bootstrap resamples of the out-of-sample trades over 90 days at their historical rate. It was run for every configuration with positive out-of-sample net, the top 60 overall and the top 20 per strategy; others show it as unknown, which also fails that gate condition (they already fail on net).",
    `Gate drawdown limit: 8.5% of the founder's $${ACCOUNT_USD} account = $${r2(ACCOUNT_USD * 0.085)}.`,
    "Multiple testing: probability of backtest overfitting by CSCV over monthly P&L split into 12 blocks (924 combinations); deflated Sharpe of the best configuration's monthly out-of-sample P&L against every configuration tested.",
  ];

  // Save.
  const rows: Record<string, unknown>[] = [];
  const now = new Date().toISOString();
  const row = (scope: string, params: Record<string, unknown>, result: Record<string, unknown>) => ({ kind: "strategy_compare", scope, params_hash: hashParams(params), params, result, candles_from: iso(fromAll), candles_to: iso(toAll), computed_at: now });
  for (const r of all) {
    const params = { sweep: PREFIX + "2026-10-31", strategy: r.strategy, timeframeMinutes: r.tf, config: r.cfg, costs: COSTS, accountUsd: ACCOUNT_USD };
    rows.push(row(`${PREFIX}${r.strategy === "hedge" ? "hedge-flow" : r.strategy}-tf${r.tf}-${r.key}`, params, {
      label: describe(r), strategy: r.strategy, timeframeMinutes: r.tf, config: r.cfg, key: r.key,
      out_of_sample: { ...r.oosMetrics, positiveWindows: r.positiveWindows, windows: tw.length, pLoss90: r.pLoss90, exits: r.exits },
      full_period: r.fullMetrics, walk_forward_windows: r.windows, counts: r.counts, monte_carlo: r.monteCarlo,
      gate: r.gate, live_support: liveSupport(r.strategy, r.tf, r.cfg),
      ...(r.gate!.pass ? { equity_daily: equityDaily(r.oos as unknown as ConfigTrade[], oosStart, toAll) } : {}),
    }));
  }
  for (const [k, p] of Object.entries(pickers)) {
    rows.push(row(`${PREFIX}picker-${k === "hedge" ? "hedge-flow" : k}`, { sweep: PREFIX + "2026-10-31", picker: k, costs: COSTS, accountUsd: ACCOUNT_USD }, {
      label: `Walk-forward picker (${k})`, out_of_sample: { ...p.metrics, positiveWindows: p.positiveWindows, windows: p.windowsCount, pLoss90: p.monteCarlo.pLoss90 }, gate: p.gate,
      windows: p.windows, current_pick: p.currentPick, stand_aside_variant: p.standAside, monte_carlo: p.monteCarlo, equity_daily: p.equity, assumptions,
    }));
  }
  const passing = all.filter((r) => r.gate!.pass);
  const misses = [...all].sort((a, b) => a.gate!.failed - b.gate!.failed || b.oosMetrics.netPnlUsd - a.oosMetrics.netPnlUsd).slice(0, 15);
  const summ = (r: ConfigResult) => ({ strategy: r.strategy, timeframeMinutes: r.tf, key: r.key, label: describe(r), oos: r.oosMetrics, positiveWindows: r.positiveWindows, windows: tw.length, pLoss90: r.pLoss90, gate: r.gate, counts: r.counts });
  rows.push(row(`${PREFIX}summary`, { sweep: PREFIX + "2026-10-31", summary: true, costs: COSTS }, {
    label: "Founder exit and fee sweep, summary", configurationsTested: all.length, perStrategyTimeframe: grid.length, timeframes: TF,
    passing: passing.map(summ), closestMisses: misses.map(summ), top10: byNet.slice(0, 10).map(summ),
    top10ByStrategy: Object.fromEntries((["reentry", "pullback", "hedge"] as StratKey[]).map((s) => [s, byNet.filter((r) => r.strategy === s).slice(0, 10).map(summ)])),
    pickers: Object.fromEntries(Object.entries(pickers).map(([k, p]) => [k, { metrics: p.metrics, positiveWindows: p.positiveWindows, windows: p.windowsCount, pLoss90: p.monteCarlo.pLoss90, gate: p.gate, currentPick: p.currentPick, standAside: p.standAside.metrics }])),
    multipleTesting: multiple, coverage, assumptions, date_range: { from: iso(fromAll), to: iso(toAll) },
  }));

  const ids = new Map<string, string>();
  if (!DRY) {
    for (let i = 0; i < rows.length; i += 200) {
      const { data, error: e } = await db.from("backtests").upsert(rows.slice(i, i + 200) as never, { onConflict: "kind,scope,params_hash" }).select("id,scope");
      if (e) throw new Error(e.message);
      for (const d of data ?? []) ids.set(d.scope as string, d.id as string);
    }
    log("saved rows", ids.size);
  }
  const out = {
    configurations: all.length, minStakeUsd: MIN_STAKE, grid: grid.length, timeframes: TF, coverage, months, windows: tw.length,
    passing: passing.map((r) => ({ ...summ(r), id: ids.get(`${PREFIX}${r.strategy === "hedge" ? "hedge-flow" : r.strategy}-tf${r.tf}-${r.key}`) })),
    closestMisses: misses.map((r) => ({ ...summ(r), id: ids.get(`${PREFIX}${r.strategy === "hedge" ? "hedge-flow" : r.strategy}-tf${r.tf}-${r.key}`) })),
    top10: byNet.slice(0, 10).map((r) => ({ ...summ(r), id: ids.get(`${PREFIX}${r.strategy === "hedge" ? "hedge-flow" : r.strategy}-tf${r.tf}-${r.key}`) })),
    pickers: Object.fromEntries(Object.entries(pickers).map(([k, p]) => [k, { id: ids.get(`${PREFIX}picker-${k === "hedge" ? "hedge-flow" : k}`), metrics: p.metrics, positiveWindows: p.positiveWindows, windows: p.windowsCount, pLoss90: p.monteCarlo.pLoss90, gate: p.gate, currentPick: p.currentPick, standAside: p.standAside.metrics, picks: p.windows.map((w) => `${w.from} ${w.pick} ${w.testNetUsd}`) }])),
    multiple, summaryId: ids.get(`${PREFIX}summary`),
    makerMissed: Object.fromEntries((["taker", "maker_entry_tp", "maker_all"] as const).flatMap((o) => [1, 3].map((n) => { const xs = all.filter((r) => r.cfg.order === o && (o === "taker" || r.cfg.cancelBars === n)); return [`${o}-n${n}`, { configs: xs.length, missedEntries: xs.reduce((a, r) => a + r.counts.missedEntries, 0), fills: xs.reduce((a, r) => a + r.counts.filled, 0), exitFallbacks: xs.reduce((a, r) => a + r.counts.makerExitFallbacks, 0) }]; }))),
    candidates: Object.fromEntries([...cands].map(([k, v]) => [k, v.length])),
  };
  writeFileSync("/tmp/sweep-result.json", JSON.stringify(out, null, 1));
  log("done; /tmp/sweep-result.json");
}

main().catch((e) => { console.error(e); process.exit(1); });
