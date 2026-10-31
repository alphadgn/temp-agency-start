/**
 * Founder default exit set (2026-10-31): BACKTEST ONLY. Changes no strategy,
 * setting or live parameter; writes only `backtests` rows (kind
 * "strategy_compare", scope "founder-defaults-2026-10-31-...").
 *
 * The exact set: limit (maker, post-only) entry cancelled after 3 bars,
 * stationary stop 2% (taker), trailing stop starting after +1R (taker, trail
 * distance = 1R = 2%), no take-profit. Same engine, data, fees, slippage,
 * minimums, walk-forward windows, Monte Carlo and gate as founder-sweep.
 *
 * Run: bun scripts/founder-defaults-backtest.ts <dir-with-XBT/ETH/SOL.csv> [--dry]
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

import { aggregate, equityDaily, hedgeCandidates, pullbackCandidates, reentryCandidates } from "../src/domain/exit-config-backtest";
import {
  configKey, monthBook, monthIndex, monthStartMs, profitabilityGate, runSweep, testWindows, withSignalFeatures,
  TRAIN_MONTHS, type SweepBars, type SweepCandidate, type SweepConfig, type SweepTrade,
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
const FINAL = process.argv.includes("--final");
const PREFIX = FINAL ? "founder-final-2026-10-31-" : "founder-defaults-2026-10-31-";
const REENTRY_ID = "affa77c3-53de-4894-9fca-6e06de39460e";
const MYKRAKEN_ID = "49476c47-4547-4522-82c4-6626f2ac6598";
const PULLBACK_ID = "5496ec01-b64b-4ba3-8435-0b1f17da2c2f";
const FEES = { takerFee: 0.008, makerFee: 0.004, slippageBps: 25 };
const ACCOUNT_USD = 27.94;
const BASE_YEAR = 2020;
const DAY = 86_400_000;
// --final: the founder's final set (trail 3x ATR(14) of the signal timeframe, starting after +1R).
const CFG: SweepConfig = FINAL
  ? { order: "maker_entry_tp", cancelBars: 3, stop: { kind: "pct", pct: 2 }, trail: { kind: "atr_after_1r", mult: 3 }, tpPct: null }
  : { order: "maker_entry_tp", cancelBars: 3, stop: { kind: "pct", pct: 2 }, trail: { kind: "after_1r" }, tpPct: null };
const PAIRS = [
  { pair: "XBT/USDC", file: "XBT", kraken: "XBTUSDC", asset: "BTC" },
  { pair: "ETH/USDC", file: "ETH", kraken: "ETHUSDC", asset: "ETH" },
  { pair: "SOL/USDC", file: "SOL", kraken: "SOLUSDC", asset: "SOL" },
] as const;

const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10_000) / 10_000;
const iso = (t: number) => new Date(t).toISOString();
const log = (...a: unknown[]) => console.error(new Date().toISOString().slice(11, 19), ...a);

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
function metricsOf(trades: readonly SweepTrade[]) {
  const s = [...trades].sort((a, b) => a.closedAt - b.closedAt);
  let eq = 0, peak = 0, dd = 0, gw = 0, gl = 0, w = 0;
  for (const t of s) { eq += t.pnlUsd; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); if (t.pnlUsd > 0) { gw += t.pnlUsd; w++; } else gl -= t.pnlUsd; }
  const n = s.length;
  return { trades: n, netPnlUsd: r2(eq), profitFactor: gl > 0 ? r2(gw / gl) : gw > 0 ? 99 : null, winRate: n ? r4(w / n) : null, expectancyUsd: n ? r4(eq / n) : null, maxDrawdownUsd: r2(dd) };
}

async function main() {
  const db = createClient(process.env["SUPABASE_URL"]!, process.env["SUPABASE_SERVICE_ROLE_KEY"]!, { auth: { persistSession: false } });
  const { data: strategies, error } = await db.from("strategies").select("id,name,kind,params").in("id", [REENTRY_ID, MYKRAKEN_ID, PULLBACK_ID]);
  if (error) throw new Error(error.message);
  const byId = new Map(strategies!.map((s) => [s.id, s]));
  const ruleSets: { key: string; id: string; name: string; rules: StrategyRule[] }[] = [REENTRY_ID, MYKRAKEN_ID].map((id) => ({ key: id === REENTRY_ID ? "reentry" : "mykraken", id, name: byId.get(id)!.name, rules: (byId.get(id)!.params as { rules: StrategyRule[] }).rules }));
  const pbParams = readPullbackParams((byId.get(PULLBACK_ID)!.params as { pullback?: unknown }).pullback);
  const hedgeParams = hedgeDefaults("flow", "kraken");

  const ap = (await (await fetch("https://api.kraken.com/0/public/AssetPairs?pair=XBTUSDC,ETHUSDC,SOLUSDC")).json()) as { result: Record<string, { altname: string; ordermin: string; costmin?: string; tick_size?: string; pair_decimals: number }> };
  const meta = new Map(Object.values(ap.result).map((v) => [v.altname, { orderMin: Number(v.ordermin), costMin: v.costmin ? Number(v.costmin) : null, tick: v.tick_size ? Number(v.tick_size) : 10 ** -v.pair_decimals }]));

  const bars = new Map<string, SweepBars>();
  const cands = new Map<string, SweepCandidate[]>();
  const tfOf = new Map<string, number>();
  const push = (k: string, xs: SweepCandidate[]) => cands.set(k, [...(cands.get(k) ?? []), ...xs]);
  let fromAll = Infinity, toAll = 0, MIN_STAKE = 0;
  const coverage: { pair: string; from: string; to: string; bars: number }[] = [];

  for (const p of PAIRS) {
    log("loading", p.pair);
    const c = load(p.file);
    const m = meta.get(p.kraken)!;
    bars.set(p.pair, { pair: p.pair, t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, orderMin: m.orderMin, costMin: m.costMin, barMs: MINUTE_MS, tick: m.tick });
    const from = c.t[0]!, to = c.t[c.t.length - 1]! + MINUTE_MS;
    fromAll = Math.min(fromAll, from); toAll = Math.max(toAll, to);
    coverage.push({ pair: p.pair, from: iso(from), to: iso(to), bars: c.t.length });
    const daily = aggregate(c, 1440);
    MIN_STAKE = Math.max(MIN_STAKE, minimumOrderUsd({ orderMin: m.orderMin, costMin: m.costMin, price: c.c[c.c.length - 1]!, usdRate: 1, feeRate: FEES.takerFee }) ?? 0);

    for (const rs of ruleSets) {
      const rule = rs.rules.find((r) => r.asset === p.asset);
      if (!rule) continue;
      const ind = spotIndicatorsOf(rule);
      const tf = ind.intervalMinutes;
      tfOf.set(rs.key, tf);
      const sig = tf === 1440 ? daily : aggregate(c, tf);
      const rc = reentryCandidates(p.pair, sig, { floorPoints: spotEdgeFloorPoints(rule), meanBars: ind.meanBars, rsiPeriod: ind.rsiPeriod, rsiBuyBelow: rsiBuyBelowOf(rule), spotEntry: spotEntryOf(rule), logic: entryLogicOf(rule), barMs: tf * MINUTE_MS });
      push(rs.key, withSignalFeatures(p.pair, rc.map((x) => x.t), sig, tf * MINUTE_MS));
    }
    if (pbParams.assets.includes(p.asset as "BTC")) {
      const tf = pbParams.timeframe_minutes;
      tfOf.set("pullback", tf);
      const sig = aggregate(c, tf);
      const pc = pullbackCandidates(p.pair, sig, daily, pbParams as unknown as PullbackParams, DEFAULT_TAKER_RATE);
      push("pullback", withSignalFeatures(p.pair, pc.map((x) => x.t), sig, tf * MINUTE_MS));
    }
    if (hedgeParams.assets.includes(p.asset as "BTC")) {
      tfOf.set("hedge", 1);
      const decisions: number[] = [];
      for (let ms = monthStart(from); ms < to; ms = nextMonth(ms)) {
        const fb = flowSlice(c, ms - 2 * DAY, Math.min(nextMonth(ms), to));
        if (fb.length < hedgeParams.min_bars + 2) continue;
        for (const x of hedgeCandidates(p.pair, fb, hedgeParams, ms)) if (x.t < nextMonth(ms)) decisions.push(x.t);
      }
      push("hedge", withSignalFeatures(p.pair, decisions, aggregate(c, 1), MINUTE_MS));
    }
  }
  for (const [k, v] of cands) cands.set(k, v.sort((a, b) => a.t - b.t));

  const months = monthIndex(toAll - 1, BASE_YEAR) + 1;
  const oosStart = monthStartMs(TRAIN_MONTHS, BASE_YEAR);
  const tw = testWindows(months);
  const runs = [
    { key: "reentry", label: `Re-entry strategy (armed, ${REENTRY_ID.slice(0, 8)})`, stake: 4, dailyCap: ruleSets[0]!.rules[0]!.daily_cap_usd, cooldown: 0 },
    { key: "mykraken", label: `My Kraken strategy (${MYKRAKEN_ID.slice(0, 8)})`, stake: 6, dailyCap: ruleSets[1]!.rules[0]!.daily_cap_usd, cooldown: 0 },
    { key: "pullback", label: "Perfect Pullback", stake: 4, dailyCap: null, cooldown: 0 },
    { key: "hedge", label: "Hedge Point (Order-flow)", stake: 4, dailyCap: null, cooldown: (hedgeParams.cooldown_bars + 1) * MINUTE_MS },
  ];
  const out: Record<string, unknown>[] = [];
  const rows: Record<string, unknown>[] = [];
  for (const r of runs) {
    const cs = cands.get(r.key) ?? [];
    const costs = { stakeUsd: r.stake, ...FEES };
    const res = runSweep({ bars, candidates: cs, cfg: CFG, costs, dailyCapUsd: r.dailyCap, cooldownMs: r.cooldown });
    const oos = res.trades.filter((t) => t.openedAt >= oosStart);
    const book = monthBook(res.trades, months, BASE_YEAR);
    const windows = tw.map((w) => {
      let n = 0, net = 0;
      for (let m = w.from; m < w.to; m++) { n += book.n[m]!; net += book.pnl[m]!; }
      return { from: iso(monthStartMs(w.from, BASE_YEAR)).slice(0, 10), to: iso(Math.min(monthStartMs(w.to, BASE_YEAR), toAll)).slice(0, 10), trades: n, netPnlUsd: r2(net) };
    });
    const positive = windows.filter((w) => w.netPnlUsd > 0).length;
    const om = metricsOf(oos);
    const mc = monteCarlo(oos, { startEquityUsd: 100, floorUsd: 30, resamples: 5000, seed: 7 });
    const gate = profitabilityGate({ netPnlUsd: om.netPnlUsd, profitFactor: om.profitFactor, trades: om.trades, positiveWindows: positive, windows: tw.length, pLoss90: mc.pLoss90, maxDrawdownUsd: om.maxDrawdownUsd }, ACCOUNT_USD, r.stake, MIN_STAKE);
    const exits = { take_profit: 0, fixed_stop: 0, trailing_stop: 0 };
    for (const t of oos) exits[t.reason]++;
    const summary = {
      strategy: r.label, timeframeMinutes: tfOf.get(r.key) ?? null, stakeUsd: r.stake, config: configKey(CFG),
      candidates: res.candidates, missedEntries: res.missedEntries, filled: res.trades.length + res.openAtEnd,
      oos: om, full: metricsOf(res.trades), exits, positiveWindows: positive, windows: tw.length,
      pLoss90: mc.pLoss90, gate,
    };
    out.push(summary);
    const scope = `${PREFIX}${r.key}`;
    rows.push({
      kind: "strategy_compare", scope, params_hash: hashParams({ scope, cfg: CFG, stake: r.stake }),
      params: { label: `${FINAL ? "Founder final set" : "Founder default set"}: ${r.label}`, strategy: r.key, timeframeMinutes: tfOf.get(r.key) ?? null, stakeUsd: r.stake, config: CFG, configKey: configKey(CFG), fees: FEES, accountUsd: ACCOUNT_USD, backtestOnly: true },
      result: { ...summary, windowsDetail: windows, monteCarlo: { resamples: mc.resamples, pLoss90: mc.pLoss90, pLoss30: mc.pLoss30, maxDrawdown: mc.maxDrawdown }, equity_daily: equityDaily(oos as never, oosStart, toAll), coverage },
      candles_from: iso(fromAll), candles_to: iso(toAll),
    });
  }
  console.log(JSON.stringify({ coverage, oosFrom: iso(oosStart), minStakeUsd: r2(MIN_STAKE), results: out }, null, 1));
  if (DRY) return;
  const { data, error: e } = await db.from("backtests").upsert(rows as never, { onConflict: "kind,scope,params_hash" }).select("id,scope");
  if (e) throw new Error(e.message);
  console.log(JSON.stringify(data));
}
main().catch((e) => { console.error(e); process.exit(1); });
