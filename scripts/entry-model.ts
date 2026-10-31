/**
 * Entry-signal prediction model (2026-10-31): BACKTEST / RESEARCH ONLY.
 * Changes no strategy or live setting; writes only `backtests` rows
 * (kind "entry_model", scope "entry-model-2026-10-31-...").
 *
 * Spot: every Re-entry (founder's affa77c3 rules), Perfect Pullback and Hedge
 * Point (Order-flow) entry signal on BTC/ETH/SOL-USDC since 2020, labelled by
 * whether the trade made money net of fees under the armed strategy's current
 * exits (taker, stop 3.5%, trailing 3.5%, take-profit 3%, $4 stake, 0.80%
 * taker fee, 25 bp slippage). Features at the entry moment from
 * src/domain/entry-features.ts (closed bars only). Pooled L2 logistic model,
 * walk-forward 12-month train / 3-month test, threshold chosen on train.
 *
 * Prediction markets: settled Kalshi BTC/ETH/SOL event contracts, their own
 * features (model edge, price, spread, hours left, distance in sigma), same
 * walk-forward method.
 *
 * Run: bun scripts/entry-model.ts <dir-with-XBT/ETH/SOL.csv> [--dry]
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

import { aggregate, hedgeCandidates, lowerBound, pullbackCandidates, reentryCandidates } from "../src/domain/exit-config-backtest";
import { monthIndex, monthStartMs, profitabilityGate, walkSweep, withSignalFeatures, type SweepBars, type SweepConfig, type SweepTrade } from "../src/domain/exit-sweep";
import { auc, brier, bucketTable, calibration, fitLogistic, pickThreshold, predict, rowFor, type LogisticModel } from "../src/domain/entry-model";
import { ENTRY_FEATURES, UNAVAILABLE_FEATURES, featuresAt, indicators, lastClosed, type EntryFeatures, type FBar, type SeriesInd } from "../src/domain/entry-features";
import { DEFAULT_TAKER_RATE } from "../src/domain/fees";
import { hedgeDefaults } from "../src/domain/hedge-point";
import { fillGaps, MINUTE_MS, type FlowBar } from "../src/domain/order-flow";
import { monteCarlo } from "../src/domain/probability";
import { readPullbackParams, type PullbackParams } from "../src/domain/pullback";
import { entryLogicOf, rsiBuyBelowOf, spotEdgeFloorPoints, spotEntryOf, spotIndicatorsOf, type StrategyRule } from "../src/domain/strategy";
import { hourlySigma, kalshiTakerFee, priceEventMarket } from "../src/domain/kalshi-event-edge";

const DIR = process.argv[2] ?? "/tmp/fr";
const DRY = process.argv.includes("--dry");
const PREFIX = "entry-model-2026-10-31-";
const REENTRY_ID = "affa77c3-53de-4894-9fca-6e06de39460e";
const PULLBACK_ID = "5496ec01-b64b-4ba3-8435-0b1f17da2c2f";
const STAKE = 4;
const ACCOUNT_USD = 27.94;
const COSTS = { stakeUsd: STAKE, takerFee: 0.008, makerFee: 0.004, slippageBps: 25 };
const EXIT: SweepConfig = { order: "taker", cancelBars: 0, stop: { kind: "pct", pct: 3.5 }, trail: { kind: "pct", pct: 3.5 }, tpPct: 3 };
const BASE_YEAR = 2020;
const DAY = 86_400_000;
const PAIRS = [
  { pair: "XBT/USDC", file: "XBT", kraken: "XBTUSDC", asset: "BTC" },
  { pair: "ETH/USDC", file: "ETH", kraken: "ETHUSDC", asset: "ETH" },
  { pair: "SOL/USDC", file: "SOL", kraken: "SOLUSDC", asset: "SOL" },
] as const;
type Strat = "reentry" | "pullback" | "hedge";
const log = (...a: unknown[]) => console.error(new Date().toISOString().slice(11, 19), ...a);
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
/** 1m columns -> closed bars of `minutes`, with aggressor buy/sell notional. */
function fbars(c: Cols, minutes: number): FBar[] {
  const ms = minutes * MINUTE_MS;
  const out: FBar[] = [];
  let cur: { t: number; o: number; h: number; l: number; c: number; v: number; bn: number; sn: number } | null = null;
  for (let i = 0; i < c.t.length; i++) {
    const b = Math.floor(c.t[i]! / ms) * ms;
    if (!cur || cur.t !== b) { if (cur) out.push(cur); cur = { t: b, o: c.o[i]!, h: c.h[i]!, l: c.l[i]!, c: c.c[i]!, v: c.v[i]!, bn: c.bn[i]!, sn: c.sn[i]! }; }
    else { cur.h = Math.max(cur.h, c.h[i]!); cur.l = Math.min(cur.l, c.l[i]!); cur.c = c.c[i]!; cur.v += c.v[i]!; cur.bn += c.bn[i]!; cur.sn += c.sn[i]!; }
  }
  if (cur) out.push(cur);
  return out;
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
function hashParams(v: unknown): string { const s = JSON.stringify(v); let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16); }

interface Sample { strat: Strat; pair: string; t: number; f: EntryFeatures; trade: SweepTrade; fwd24: number | null }

function metricsOf(trades: readonly SweepTrade[]) {
  const s = [...trades].sort((a, b) => a.closedAt - b.closedAt);
  let eq = 0, peak = 0, dd = 0, gw = 0, gl = 0, w = 0;
  for (const t of s) { eq += t.pnlUsd; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); if (t.pnlUsd > 0) { gw += t.pnlUsd; w++; } else gl -= t.pnlUsd; }
  return { trades: s.length, netPnlUsd: r2(eq), profitFactor: gl > 0 ? r2(gw / gl) : gw > 0 ? 99 : null, winRate: s.length ? r4(w / s.length) : null, maxDrawdownUsd: r2(dd) };
}
/** One position per pair at a time (plus a cooldown for the Hedge Point), in time order. */
function takeSequential(samples: readonly Sample[], keep: (s: Sample) => boolean, cooldownMs: Record<Strat, number>): SweepTrade[] {
  const busy = new Map<string, number>();
  const out: SweepTrade[] = [];
  for (const s of [...samples].sort((a, b) => a.t - b.t)) {
    if (!keep(s)) continue;
    const k = `${s.strat}|${s.pair}`;
    if ((busy.get(k) ?? 0) > s.t) continue;
    out.push(s.trade);
    busy.set(k, s.trade.closedAt + cooldownMs[s.strat]);
  }
  return out;
}

const FEATS = [...ENTRY_FEATURES, "is_pullback", "is_hedge"];
const featRecord = (s: Sample): Record<string, number | null | undefined> => ({ ...s.f, is_pullback: s.strat === "pullback" ? 1 : 0, is_hedge: s.strat === "hedge" ? 1 : 0 });

async function main() {
  const db = createClient(process.env["SUPABASE_URL"]!, process.env["SUPABASE_SERVICE_ROLE_KEY"]!, { auth: { persistSession: false } });
  const { data: strategies, error } = await db.from("strategies").select("id,params").in("id", [REENTRY_ID, PULLBACK_ID]);
  if (error) throw new Error(error.message);
  const reRules = ((strategies!.find((s) => s.id === REENTRY_ID)!.params) as { rules: StrategyRule[] }).rules;
  const pbParams = readPullbackParams(((strategies!.find((s) => s.id === PULLBACK_ID)!.params) as { pullback?: unknown }).pullback);
  const hedgeParams = hedgeDefaults("flow", "kraken");
  const ap = (await (await fetch("https://api.kraken.com/0/public/AssetPairs?pair=XBTUSDC,ETHUSDC,SOLUSDC")).json()) as { result: Record<string, { altname: string; ordermin: string; costmin?: string; tick_size?: string; pair_decimals: number }> };
  const meta = new Map(Object.values(ap.result).map((v) => [v.altname, { orderMin: Number(v.ordermin), costMin: v.costmin ? Number(v.costmin) : null, tick: v.tick_size ? Number(v.tick_size) : 10 ** -v.pair_decimals }]));

  const samples: Sample[] = [];
  const series = new Map<string, { h1: SeriesInd; h4: SeriesInd; d1: SeriesInd }>();
  const coverage: { pair: string; from: string; to: string }[] = [];
  let toAll = 0;
  // BTC first: its trend is a feature for the alts.
  for (const p of PAIRS) {
    log("loading", p.pair);
    const c = load(p.file);
    const m = meta.get(p.kraken)!;
    const bars: SweepBars = { pair: p.pair, t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, orderMin: m.orderMin, costMin: m.costMin, barMs: MINUTE_MS, tick: m.tick };
    const from = c.t[0]!, to = c.t[c.t.length - 1]! + MINUTE_MS;
    toAll = Math.max(toAll, to);
    coverage.push({ pair: p.pair, from: iso(from), to: iso(to) });
    const s = { h1: indicators(fbars(c, 60), 60 * MINUTE_MS), h4: indicators(fbars(c, 240), 240 * MINUTE_MS), d1: indicators(fbars(c, 1440), DAY) };
    series.set(p.pair, s);
    const btc = series.get("XBT/USDC")!.h1;
    const daily = aggregate(c, 1440);
    const decisions: { strat: Strat; t: number; limit: number; atrPct: number | null }[] = [];
    const rule = reRules.find((r) => r.asset === p.asset);
    if (rule) {
      const ind = spotIndicatorsOf(rule);
      const sig = aggregate(c, ind.intervalMinutes);
      const rc = reentryCandidates(p.pair, sig, { floorPoints: spotEdgeFloorPoints(rule), meanBars: ind.meanBars, rsiPeriod: ind.rsiPeriod, rsiBuyBelow: rsiBuyBelowOf(rule), spotEntry: spotEntryOf(rule), logic: entryLogicOf(rule), barMs: ind.intervalMinutes * MINUTE_MS });
      for (const x of withSignalFeatures(p.pair, rc.map((y) => y.t), sig, ind.intervalMinutes * MINUTE_MS)) decisions.push({ strat: "reentry", ...x });
    }
    if (pbParams.assets.includes(p.asset as "BTC")) {
      const sig = aggregate(c, pbParams.timeframe_minutes);
      const pc = pullbackCandidates(p.pair, sig, daily, pbParams as unknown as PullbackParams, DEFAULT_TAKER_RATE);
      for (const x of withSignalFeatures(p.pair, pc.map((y) => y.t), sig, pbParams.timeframe_minutes * MINUTE_MS)) decisions.push({ strat: "pullback", ...x });
    }
    if (hedgeParams.assets.includes(p.asset as "BTC")) {
      const ts: number[] = [];
      for (let ms = monthStart(from); ms < to; ms = nextMonth(ms)) {
        const fb = flowSlice(c, ms - 2 * DAY, Math.min(nextMonth(ms), to));
        if (fb.length < hedgeParams.min_bars + 2) continue;
        for (const x of hedgeCandidates(p.pair, fb, hedgeParams, ms)) if (x.t < nextMonth(ms)) ts.push(x.t);
      }
      for (const x of withSignalFeatures(p.pair, ts, aggregate(c, 1), MINUTE_MS)) decisions.push({ strat: "hedge", ...x });
    }
    for (const dcs of decisions) {
      const i0 = lowerBound(c.t, dcs.t);
      if (i0 >= c.t.length) continue;
      const w = walkSweep(bars, i0, { pair: p.pair, t: dcs.t, limit: dcs.limit, atrPct: dcs.atrPct }, EXIT, COSTS);
      if (!w.trade) continue;
      const f = featuresAt({ t: dcs.t, h1: s.h1, h4: s.h4, d1: s.d1, btc1h: btc });
      const j = lastClosed(s.h1, dcs.t);
      const k = lastClosed(s.h1, dcs.t + DAY);
      const fwd24 = j >= 0 && k > j && s.h1.bars[k]!.t + 3_600_000 <= dcs.t + DAY + 3_600_000 ? s.h1.bars[k]!.c / s.h1.bars[j]!.c - 1 : null;
      samples.push({ strat: dcs.strat, pair: p.pair, t: dcs.t, f, trade: w.trade, fwd24 });
    }
    log(p.pair, "samples so far", samples.length);
  }
  samples.sort((a, b) => a.t - b.t);

  // kNN analogue P(up 24h): the 50 nearest earlier decisions whose 24h outcome was known at the time.
  log("kNN analogue");
  const KF = ["ret_1d", "ret_7d", "rsi_1h", "atr_pct_1h", "ema50_dist"] as const;
  const vec = (s: Sample) => KF.map((k) => s.f[k] ?? Number.NaN);
  const sc = KF.map((k) => { const xs = samples.map((s) => s.f[k]).filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v)); const m = xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length); return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length)) || 1; });
  const known: { t: number; v: number[]; up: number }[] = [];
  let ptr = 0;
  const pending = [...samples].filter((s) => s.fwd24 !== null).sort((a, b) => a.t + DAY - (b.t + DAY));
  for (const s of samples) {
    while (ptr < pending.length && pending[ptr]!.t + DAY <= s.t) { const q = pending[ptr]!; known.push({ t: q.t, v: vec(q), up: q.fwd24! > 0 ? 1 : 0 }); ptr++; }
    const v = vec(s);
    if (known.length < 200 || v.some((x) => !Number.isFinite(x))) { s.f.knn_pup = null; continue; }
    const pool = known.slice(-3000);
    const d = pool.map((q) => { let x = 0; for (let j = 0; j < v.length; j++) { const e = (v[j]! - q.v[j]!) / sc[j]!; x += Number.isFinite(e) ? e * e : 9; } return [x, q.up] as const; }).sort((a, b) => a[0] - b[0]).slice(0, 50);
    s.f.knn_pup = d.reduce((a, x) => a + x[1], 0) / d.length;
  }

  // Walk-forward: train 12 months (labels closed before the test starts), test 3 months.
  const months = monthIndex(toAll - 1, BASE_YEAR) + 1;
  const cooldown: Record<Strat, number> = { reentry: 0, pullback: 0, hedge: (hedgeParams.cooldown_bars + 1) * MINUTE_MS };
  const oosScores: number[] = [], oosLabels: number[] = [], oosPnl: number[] = [];
  const oosByStrat: Record<Strat, { s: number[]; y: number[] }> = { reentry: { s: [], y: [] }, pullback: { s: [], y: [] }, hedge: { s: [], y: [] } };
  const baseTrades: SweepTrade[] = [], keptTrades: SweepTrade[] = [];
  const windows: { from: string; to: string; trainN: number; testN: number; threshold: number | null; auc: number | null; baseNet: number; keptNet: number; keptTrades: number }[] = [];
  const coefs: number[][] = [];
  let lastModel: LogisticModel | null = null, lastThreshold: number | null = null;
  for (let m0 = 12; m0 < months; m0 += 3) {
    const tS = monthStartMs(m0, BASE_YEAR), tE = Math.min(monthStartMs(m0 + 3, BASE_YEAR), toAll), trS = monthStartMs(m0 - 12, BASE_YEAR);
    const train = samples.filter((s) => s.t >= trS && s.t < tS && s.trade.closedAt <= tS);
    const test = samples.filter((s) => s.t >= tS && s.t < tE);
    if (train.length < 200 || test.length === 0) continue;
    const model = fitLogistic(FEATS, train.map((s) => rowFor({ features: FEATS }, featRecord(s))), train.map((s) => (s.trade.pnlUsd > 0 ? 1 : 0)), 1);
    const trainScores = train.map((s) => predict(model, rowFor(model, featRecord(s))));
    const thr = pickThreshold(trainScores, train.map((s) => s.trade.pnlUsd), 20);
    const scored = new Map<Sample, number>();
    for (const s of test) {
      const p = predict(model, rowFor(model, featRecord(s)));
      scored.set(s, p);
      oosScores.push(p); oosLabels.push(s.trade.pnlUsd > 0 ? 1 : 0); oosPnl.push(s.trade.pnlUsd);
      oosByStrat[s.strat].s.push(p); oosByStrat[s.strat].y.push(s.trade.pnlUsd > 0 ? 1 : 0);
    }
    const base = takeSequential(test, () => true, cooldown);
    const kept = thr ? takeSequential(test, (s) => scored.get(s)! >= thr.threshold, cooldown) : [];
    baseTrades.push(...base); keptTrades.push(...kept);
    coefs.push([...model.weights.slice(1)]);
    windows.push({ from: iso(tS).slice(0, 10), to: iso(tE).slice(0, 10), trainN: train.length, testN: test.length, threshold: thr?.threshold ?? null, auc: auc([...scored.values()], test.map((s) => (s.trade.pnlUsd > 0 ? 1 : 0))), baseNet: r2(base.reduce((a, t) => a + t.pnlUsd, 0)), keptNet: r2(kept.reduce((a, t) => a + t.pnlUsd, 0)), keptTrades: kept.length });
    lastModel = model; lastThreshold = thr?.threshold ?? null;
  }
  const importance = FEATS.map((f, j) => ({ feature: f, meanAbsCoef: r4(coefs.reduce((a, w) => a + Math.abs(w[j]!), 0) / Math.max(1, coefs.length)), meanCoef: r4(coefs.reduce((a, w) => a + w[j]!, 0) / Math.max(1, coefs.length)), sameSign: coefs.length ? r2(Math.max(coefs.filter((w) => w[j]! > 0).length, coefs.filter((w) => w[j]! < 0).length) / coefs.length) : 0 })).sort((a, b) => b.meanAbsCoef - a.meanAbsCoef);
  const top = importance.slice(0, 6).map((i) => i.feature);
  const oosSamples = samples.filter((s) => s.t >= monthStartMs(12, BASE_YEAR));
  const tables = Object.fromEntries(top.map((f) => [f, bucketTable(oosSamples.map((s) => featRecord(s)[f] ?? null), oosSamples.map((s) => (s.trade.pnlUsd > 0 ? 1 : 0)), oosSamples.map((s) => s.trade.pnlUsd), 5).map((b) => ({ ...b, from: r4(b.from), to: r4(b.to), winRate: r4(b.winRate), meanPnl: r4(b.meanPnl) }))]));
  const keptM = metricsOf(keptTrades), baseM = metricsOf(baseTrades);
  const mc = monteCarlo(keptTrades, { startEquityUsd: 100, floorUsd: 30, resamples: 5000, seed: 7 });
  const gate = profitabilityGate({ netPnlUsd: keptM.netPnlUsd, profitFactor: keptM.profitFactor, trades: keptM.trades, positiveWindows: windows.filter((w) => w.keptNet > 0).length, windows: windows.length, pLoss90: mc.pLoss90, maxDrawdownUsd: keptM.maxDrawdownUsd }, ACCOUNT_USD, STAKE);
  const spot = {
    samples: samples.length,
    byStrategy: Object.fromEntries((["reentry", "pullback", "hedge"] as Strat[]).map((s) => [s, { samples: samples.filter((x) => x.strat === s).length, oosAuc: auc(oosByStrat[s].s, oosByStrat[s].y) }])),
    baseRate: r4(samples.filter((s) => s.trade.pnlUsd > 0).length / samples.length),
    oos: { auc: auc(oosScores, oosLabels), brier: brier(oosScores, oosLabels), calibration: calibration(oosScores, oosLabels, 10).map((b) => ({ predicted: r4(b.predicted), observed: r4(b.observed), n: b.n })) },
    baseline: baseM, filtered: keptM, pLoss90: mc.pLoss90, gate, windows, importance, tables,
    unavailableFeatures: UNAVAILABLE_FEATURES,
    model: lastModel ? { features: lastModel.features, mean: lastModel.mean, sd: lastModel.sd, weights: lastModel.weights, lambda: lastModel.lambda, threshold: lastThreshold, trainedTo: windows.at(-1)?.from ?? null } : null,
  };
  log("spot done", JSON.stringify({ auc: spot.oos.auc, base: baseM, kept: keptM, pass: gate.pass }));

  // Prediction markets: settled Kalshi contracts, their own features.
  const pm = await kalshiModel(db, series);

  const out = { coverage, exit: EXIT, stakeUsd: STAKE, spot, predictionMarkets: pm };
  console.log(JSON.stringify(out, null, 1));
  if (DRY) return;
  const rows = [
    { kind: "entry_model", scope: `${PREFIX}spot`, params_hash: hashParams({ s: "spot", EXIT, STAKE }), params: { label: "Entry score model: Kraken spot (Re-entry, Pullback, Hedge Point)", exit: EXIT, stakeUsd: STAKE, method: "L2 logistic, walk-forward 12m train / 3m test", features: FEATS }, result: { ...spot, coverage, passes: gate.pass }, candles_from: coverage.map((c) => c.from).sort()[0], candles_to: iso(toAll) },
    { kind: "entry_model", scope: `${PREFIX}prediction`, params_hash: hashParams({ s: "pm" }), params: { label: "Entry score model: prediction markets (settled Kalshi contracts)", method: "L2 logistic, walk-forward 12m train / 3m test" }, result: { ...pm, passes: pm.gate?.pass ?? false }, candles_from: null, candles_to: null },
  ];
  const { data, error: e } = await db.from("backtests").upsert(rows as never, { onConflict: "kind,scope,params_hash" }).select("id,scope");
  if (e) throw new Error(e.message);
  console.error(JSON.stringify(data));
}

async function kalshiModel(db: ReturnType<typeof createClient>, series: Map<string, { h1: SeriesInd }>) {
  const rows: { ticker: string; asset: string; strike_type: string; floor_strike: number | null; cap_strike: number | null; close_time: string; result: string; fee_multiplier: number; quotes: [number, number, number][] }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("kalshi_settled_markets").select("ticker,asset,strike_type,floor_strike,cap_strike,close_time,result,fee_multiplier,quotes").order("close_time").range(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as typeof rows));
    if (!data || data.length < 1000) break;
  }
  const pairOf: Record<string, string> = { BTC: "XBT/USDC", ETH: "ETH/USDC", SOL: "SOL/USDC" };
  const FE = ["model_edge", "price", "spread", "hours_left", "z_strike", "sigma", "side_yes", "is_between", "hour_sin", "hour_cos", "dow_sin", "dow_cos"];
  const S: { t: number; f: Record<string, number>; win: number; pnl: number; trade: SweepTrade }[] = [];
  for (const m of rows) {
    const s = series.get(pairOf[m.asset] ?? "");
    if (!s || !Array.isArray(m.quotes)) continue;
    const close = Date.parse(m.close_time);
    const picked = new Set<number>();
    for (const target of [24, 12, 6, 3, 1]) {
      let best: [number, number, number] | null = null, bd = Infinity;
      for (const q of m.quotes) { const hl = (close - q[0]) / 3_600_000; if (hl < 1 || hl > 24) continue; const dd = Math.abs(hl - target); if (dd < bd) { bd = dd; best = q; } }
      if (!best || picked.has(best[0]) || bd > 1.5) continue;
      picked.add(best[0]);
      const [ts, bid, ask] = best;
      if (!(bid > 0 && ask < 1 && ask > bid)) continue;
      const j = lastClosed(s.h1, ts);
      if (j < 170) continue;
      const spot = s.h1.bars[j]!.c;
      const sigma = hourlySigma(s.h1.bars.slice(j - 168, j + 1).map((b) => b.c));
      const hl = (close - ts) / 3_600_000;
      if (!sigma) continue;
      const pYes = priceEventMarket({ strikeType: m.strike_type, floor: m.floor_strike, cap: m.cap_strike }, spot, sigma, hl);
      if (pYes === null) continue;
      const feeY = kalshiTakerFee(ask, 1, m.fee_multiplier), feeN = kalshiTakerFee(1 - bid, 1, m.fee_multiplier);
      const eY = pYes - ask - feeY, eN = 1 - pYes - (1 - bid) - feeN;
      const yes = eY >= eN;
      const price = yes ? ask : 1 - bid;
      const n = Math.floor(6 / price);
      if (n < 1) continue;
      const fee = kalshiTakerFee(price, n, m.fee_multiplier);
      const win = (m.result === "yes") === yes ? 1 : 0;
      const pnl = n * (win - price) - fee;
      const strike = m.strike_type === "less" ? m.cap_strike : m.floor_strike;
      const d = new Date(ts);
      S.push({
        t: ts, win, pnl,
        f: { model_edge: yes ? eY : eN, price, spread: ask - bid, hours_left: hl, z_strike: strike ? Math.log(spot / strike) / (sigma * Math.sqrt(hl / 8760)) : 0, sigma, side_yes: yes ? 1 : 0, is_between: m.strike_type === "between" ? 1 : 0, hour_sin: Math.sin((2 * Math.PI * d.getUTCHours()) / 24), hour_cos: Math.cos((2 * Math.PI * d.getUTCHours()) / 24), dow_sin: Math.sin((2 * Math.PI * d.getUTCDay()) / 7), dow_cos: Math.cos((2 * Math.PI * d.getUTCDay()) / 7) },
        trade: { pair: m.ticker, openedAt: ts, closedAt: close, pnlUsd: pnl, reason: "take_profit" },
      });
    }
  }
  S.sort((a, b) => a.t - b.t);
  if (S.length === 0) return { samples: 0, note: "no settled contract had a usable quote and price history", gate: null };
  const base0 = Date.UTC(new Date(S[0]!.t).getUTCFullYear(), new Date(S[0]!.t).getUTCMonth(), 1);
  const mIdx = (t: number) => { const d = new Date(t), b = new Date(base0); return (d.getUTCFullYear() - b.getUTCFullYear()) * 12 + d.getUTCMonth() - b.getUTCMonth(); };
  const mStart = (k: number) => { const b = new Date(base0); return Date.UTC(b.getUTCFullYear(), b.getUTCMonth() + k, 1); };
  const months = mIdx(S.at(-1)!.t) + 1;
  const sc: number[] = [], yl: number[] = [];
  const base: SweepTrade[] = [], kept: SweepTrade[] = [], modelOnly: SweepTrade[] = [];
  const windows: { from: string; to: string; trainN: number; testN: number; threshold: number | null; auc: number | null; keptNet: number; keptTrades: number; modelEdgeNet: number }[] = [];
  const coefs: number[][] = [];
  for (let m0 = 12; m0 < months; m0 += 3) {
    const tS = mStart(m0), tE = mStart(m0 + 3), trS = mStart(m0 - 12);
    const train = S.filter((s) => s.t >= trS && s.t < tS && s.trade.closedAt <= tS);
    const test = S.filter((s) => s.t >= tS && s.t < tE);
    if (train.length < 200 || test.length === 0) continue;
    const model = fitLogistic(FE, train.map((s) => FE.map((k) => s.f[k]!)), train.map((s) => s.win), 1);
    // Expected value per $1 of price: P(win) - price - fee per contract; threshold on train.
    const ev = (s: typeof S[number]) => predict(model, FE.map((k) => s.f[k]!)) - s.f["price"]! - kalshiTakerFee(s.f["price"]!, 1);
    const thr = pickThreshold(train.map(ev), train.map((s) => s.pnl), 20, Array.from({ length: 31 }, (_, i) => -0.05 + i * 0.01));
    const scores = test.map((s) => predict(model, FE.map((k) => s.f[k]!)));
    sc.push(...scores); yl.push(...test.map((s) => s.win));
    const k = thr ? test.filter((s) => ev(s) >= thr.threshold) : [];
    const me = test.filter((s) => s.f["model_edge"]! >= 0.05);
    base.push(...test.map((s) => s.trade)); kept.push(...k.map((s) => s.trade)); modelOnly.push(...me.map((s) => s.trade));
    coefs.push([...model.weights.slice(1)]);
    windows.push({ from: iso(tS).slice(0, 10), to: iso(tE).slice(0, 10), trainN: train.length, testN: test.length, threshold: thr?.threshold ?? null, auc: auc(scores, test.map((s) => s.win)), keptNet: r2(k.reduce((a, s) => a + s.pnl, 0)), keptTrades: k.length, modelEdgeNet: r2(me.reduce((a, s) => a + s.pnl, 0)) });
  }
  const km = metricsOf(kept);
  const mc = monteCarlo(kept, { startEquityUsd: 100, floorUsd: 30, resamples: 5000, seed: 7 });
  const gate = profitabilityGate({ netPnlUsd: km.netPnlUsd, profitFactor: km.profitFactor, trades: km.trades, positiveWindows: windows.filter((w) => w.keptNet > 0).length, windows: windows.length, pLoss90: mc.pLoss90, maxDrawdownUsd: km.maxDrawdownUsd }, ACCOUNT_USD, 6);
  return {
    samples: S.length, from: iso(S[0]!.t), to: iso(S.at(-1)!.t), features: FE,
    oos: { auc: auc(sc, yl), brier: brier(sc, yl), calibration: calibration(sc, yl, 10).map((b) => ({ predicted: r4(b.predicted), observed: r4(b.observed), n: b.n })) },
    allQuotes: metricsOf(base), modelEdge5pt: metricsOf(modelOnly), filtered: km, pLoss90: mc.pLoss90, gate, windows,
    importance: FE.map((f, j) => ({ feature: f, meanAbsCoef: r4(coefs.reduce((a, w) => a + Math.abs(w[j]!), 0) / Math.max(1, coefs.length)), meanCoef: r4(coefs.reduce((a, w) => a + w[j]!, 0) / Math.max(1, coefs.length)) })).sort((a, b) => b.meanAbsCoef - a.meanAbsCoef),
  };
}

main().catch((e) => { console.error(e); process.exit(1); });
