/**
 * Kalshi prediction-market model for the PAPER TOURNAMENT (2026-11-01).
 * Trains the same L2 logistic model as scripts/entry-model.ts on the most
 * recent 12 months of settled Kalshi contracts (labels closed before today),
 * picks the expected-value threshold on that training data only, and saves
 * weights + threshold to `backtests` (kind entry_model, scope
 * "kalshi-serving-2026-11-01"). The paper tournament judges it forward on new
 * data; no live order path reads this.
 *
 * Run: bun scripts/kalshi-serving-model.ts [--dry]
 */
import { createClient } from "@supabase/supabase-js";

import { fitLogistic, pickThreshold, predict } from "../src/domain/entry-model";
import { hourlySigma, kalshiTakerFee } from "../src/domain/kalshi-event-edge";
import { KALSHI_MODEL_FEATURES, kalshiSample } from "../src/domain/kalshi-model";

const DRY = process.argv.includes("--dry");
const SCOPE = "kalshi-serving-2026-11-01";
const PAIR: Record<string, string> = { BTC: "XBT/USDC", ETH: "ETH/USDC", SOL: "SOL/USDC" };
const H = 3_600_000;

async function main() {
  const db = createClient(process.env["SUPABASE_URL"]!, process.env["SUPABASE_SERVICE_ROLE_KEY"]!, { auth: { persistSession: false } });
  const now = Date.now();
  const trainFrom = now - 365 * 24 * H;

  const hourly = new Map<string, { t: number; c: number }[]>();
  for (const [asset, pair] of Object.entries(PAIR)) {
    const { data, error } = await db.rpc("candle_series", { p_pair: pair, p_interval: 60, p_from: new Date(trainFrom - 30 * 24 * H).toISOString() });
    if (error) throw new Error(error.message);
    hourly.set(asset, ((data ?? []) as number[][]).map((r) => ({ t: Number(r[0]), c: Number(r[4]) })));
  }

  const rows: { ticker: string; asset: string; strike_type: string; floor_strike: number | null; cap_strike: number | null; close_time: string; result: string; fee_multiplier: number; quotes: [number, number, number][] }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("kalshi_settled_markets").select("ticker,asset,strike_type,floor_strike,cap_strike,close_time,result,fee_multiplier,quotes").gte("close_time", new Date(trainFrom).toISOString()).order("close_time").range(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as typeof rows));
    if (!data || data.length < 1000) break;
  }

  const S: { f: number[]; win: number; pnl: number; price: number }[] = [];
  for (const m of rows) {
    const bars = hourly.get(m.asset);
    if (!bars || !Array.isArray(m.quotes)) continue;
    const close = Date.parse(m.close_time);
    const picked = new Set<number>();
    for (const target of [24, 12, 6, 3, 1]) {
      let best: [number, number, number] | null = null, bd = Infinity;
      for (const q of m.quotes) { const hl = (close - q[0]) / H; if (hl < 1 || hl > 24) continue; const dd = Math.abs(hl - target); if (dd < bd) { bd = dd; best = q; } }
      if (!best || picked.has(best[0]) || bd > 1.5) continue;
      picked.add(best[0]);
      const [ts, bid, ask] = best;
      let j = -1;
      for (let lo = 0, hi = bars.length - 1; lo <= hi;) { const k = (lo + hi) >> 1; if (bars[k]!.t + H <= ts) { j = k; lo = k + 1; } else hi = k - 1; }
      if (j < 170) continue;
      const sigma = hourlySigma(bars.slice(j - 168, j + 1).map((b) => b.c));
      if (!sigma) continue;
      const s = kalshiSample({ strikeType: m.strike_type, floor: m.floor_strike, cap: m.cap_strike, bid, ask, ts, closeMs: close, spot: bars[j]!.c, sigma, feeMultiplier: m.fee_multiplier });
      if (!s) continue;
      const n = Math.floor(6 / s.price);
      if (n < 1) continue;
      const win = (m.result === "yes") === (s.side === "yes") ? 1 : 0;
      S.push({ f: KALSHI_MODEL_FEATURES.map((k) => s.f[k]), win, pnl: n * (win - s.price) - kalshiTakerFee(s.price, n, m.fee_multiplier), price: s.price });
    }
  }
  if (S.length < 200) throw new Error(`only ${S.length} training samples`);
  const model = fitLogistic([...KALSHI_MODEL_FEATURES], S.map((s) => s.f), S.map((s) => s.win), 1);
  const ev = S.map((s) => predict(model, s.f) - s.price - kalshiTakerFee(s.price, 1));
  const thr = pickThreshold(ev, S.map((s) => s.pnl), 20, Array.from({ length: 31 }, (_, i) => -0.05 + i * 0.01));
  if (!thr) throw new Error("no threshold kept 20 training trades");
  const serving = { ...model, threshold: thr.threshold, trainedFrom: new Date(trainFrom).toISOString(), trainedTo: new Date(now).toISOString(), samples: S.length };
  console.log(JSON.stringify({ samples: S.length, threshold: thr.threshold, trainKept: thr.kept, trainPnl: Math.round(thr.trainPnl * 100) / 100 }));
  if (DRY) return;
  const { data, error } = await db.from("backtests").upsert([{
    kind: "entry_model",
    scope: SCOPE,
    params_hash: "serving-v1",
    params: { label: "Kalshi model for the paper tournament (trained on the last 12 months; threshold chosen on training data only)", features: KALSHI_MODEL_FEATURES, method: "L2 logistic" },
    result: { model: serving, passes: false, note: "Judged forward by the paper tournament, not by this training fit." },
    candles_from: new Date(trainFrom).toISOString(),
    candles_to: new Date(now).toISOString(),
  }] as never, { onConflict: "kind,scope,params_hash" }).select("id,scope");
  if (error) throw new Error(error.message);
  console.log(JSON.stringify(data));
}

main().catch((e) => { console.error(e); process.exit(1); });
