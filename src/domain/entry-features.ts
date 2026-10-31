/**
 * Features at the entry moment, point in time: every value is read from bars
 * that CLOSED at or before the decision time. Shared by the offline model
 * script and the live entry score so both compute the same numbers. Pure.
 */

export interface FBar {
  readonly t: number; // open time, ms
  readonly o: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
  readonly v: number;
  /** Aggressor buy / sell notional, when stored (Kraken trade-flow bars). */
  readonly bn?: number;
  readonly sn?: number;
}

export interface SeriesInd {
  readonly barMs: number;
  readonly bars: readonly FBar[];
  readonly rsi: Float64Array;
  readonly ema20: Float64Array;
  readonly ema50: Float64Array;
  readonly ema200: Float64Array;
  readonly atr: Float64Array;
  readonly macdHist: Float64Array;
}

const NaNArr = (n: number) => new Float64Array(n).fill(Number.NaN);

function emaArr(x: readonly number[], n: number): Float64Array {
  const out = NaNArr(x.length);
  const k = 2 / (n + 1);
  let e = Number.NaN;
  for (let i = 0; i < x.length; i++) {
    e = Number.isNaN(e) ? x[i]! : x[i]! * k + e * (1 - k);
    if (i >= n - 1) out[i] = e;
  }
  return out;
}

export function indicators(bars: readonly FBar[], barMs: number): SeriesInd {
  const n = bars.length;
  const c = bars.map((b) => b.c);
  // Wilder RSI(14)
  const rsi = NaNArr(n);
  let ag = 0, al = 0;
  for (let i = 1; i < n; i++) {
    const d = c[i]! - c[i - 1]!;
    const g = Math.max(d, 0), l = Math.max(-d, 0);
    if (i <= 14) { ag += g / 14; al += l / 14; if (i === 14) rsi[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al); }
    else { ag = (ag * 13 + g) / 14; al = (al * 13 + l) / 14; rsi[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al); }
  }
  // Wilder ATR(14)
  const atr = NaNArr(n);
  let a = 0;
  for (let i = 1; i < n; i++) {
    const tr = Math.max(bars[i]!.h - bars[i]!.l, Math.abs(bars[i]!.h - c[i - 1]!), Math.abs(bars[i]!.l - c[i - 1]!));
    if (i <= 14) { a += tr / 14; if (i === 14) atr[i] = a; }
    else { a = (a * 13 + tr) / 14; atr[i] = a; }
  }
  const e12 = emaArr(c, 12), e26 = emaArr(c, 26);
  const macd = c.map((_, i) => e12[i]! - e26[i]!);
  const firstMacd = macd.findIndex((v) => Number.isFinite(v));
  const sig = NaNArr(n);
  if (firstMacd >= 0) {
    const s = emaArr(macd.slice(firstMacd), 9);
    for (let i = 0; i < s.length; i++) sig[i + firstMacd] = s[i]!;
  }
  const macdHist = NaNArr(n);
  for (let i = 0; i < n; i++) macdHist[i] = macd[i]! - sig[i]!;
  return { barMs, bars, rsi, ema20: emaArr(c, 20), ema50: emaArr(c, 50), ema200: emaArr(c, 200), atr, macdHist };
}

/** Index of the last bar that closed at or before `t`; -1 if none. */
export function lastClosed(s: SeriesInd, t: number): number {
  let lo = 0, hi = s.bars.length - 1, ans = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (s.bars[m]!.t + s.barMs <= t) { ans = m; lo = m + 1; } else hi = m - 1;
  }
  return ans;
}

const num = (v: number) => (Number.isFinite(v) ? v : null);

function std(xs: readonly number[]): number | null {
  if (xs.length < 2) return null;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}

export const ENTRY_FEATURES = [
  "year", "month_sin", "month_cos", "dow_sin", "dow_cos", "hour_sin", "hour_cos",
  "rsi_1h", "rsi_4h", "rsi_1d",
  "ema20_dist", "ema50_dist", "ema200_dist", "ema_trend",
  "atr_pct_1h", "rv_regime",
  "vwap_dist_24h", "boll_z_1h", "macd_hist_1h", "rvol_1h",
  "flow_imb_1h", "cvd_24h",
  "ret_1d", "ret_7d", "ret_30d", "dd_30d",
  "btc_ret_7d", "btc_trend",
  "knn_pup",
] as const;

export type EntryFeatureName = (typeof ENTRY_FEATURES)[number];
export type EntryFeatures = Partial<Record<EntryFeatureName, number | null>>;

/** Features not stored historically, so never part of the trained model (reported, not guessed). */
export const UNAVAILABLE_FEATURES = ["funding", "open_interest", "gex_regime"] as const;

export function featuresAt(args: { readonly t: number; readonly h1: SeriesInd; readonly h4: SeriesInd; readonly d1: SeriesInd; readonly btc1h: SeriesInd | null }): EntryFeatures {
  const { t, h1, h4, d1 } = args;
  const d = new Date(t);
  const tau = 2 * Math.PI;
  const f: EntryFeatures = {
    year: d.getUTCFullYear(),
    month_sin: Math.sin((tau * d.getUTCMonth()) / 12), month_cos: Math.cos((tau * d.getUTCMonth()) / 12),
    dow_sin: Math.sin((tau * d.getUTCDay()) / 7), dow_cos: Math.cos((tau * d.getUTCDay()) / 7),
    hour_sin: Math.sin((tau * d.getUTCHours()) / 24), hour_cos: Math.cos((tau * d.getUTCHours()) / 24),
  };
  const i = lastClosed(h1, t);
  const i4 = lastClosed(h4, t);
  const id = lastClosed(d1, t);
  if (i4 >= 0) f.rsi_4h = num(h4.rsi[i4]!);
  if (id >= 0) f.rsi_1d = num(d1.rsi[id]!);
  if (i < 0) return f;
  const b = h1.bars;
  const close = b[i]!.c;
  f.rsi_1h = num(h1.rsi[i]!);
  const e20 = h1.ema20[i]!, e50 = h1.ema50[i]!, e200 = h1.ema200[i]!;
  f.ema20_dist = num(close / e20 - 1);
  f.ema50_dist = num(close / e50 - 1);
  f.ema200_dist = num(close / e200 - 1);
  f.ema_trend = Number.isFinite(e200) ? (e20 > e50 && e50 > e200 ? 1 : e20 < e50 && e50 < e200 ? -1 : 0) : null;
  f.atr_pct_1h = num((h1.atr[i]! / close) * 100);
  const rets = (from: number, to: number) => { const r: number[] = []; for (let k = Math.max(1, from); k <= to; k++) r.push(Math.log(b[k]!.c / b[k - 1]!.c)); return r; };
  if (i >= 720) { const s24 = std(rets(i - 23, i)), s720 = std(rets(i - 719, i)); f.rv_regime = s24 !== null && s720 ? s24 / s720 : null; }
  if (i >= 23) {
    let pv = 0, vv = 0;
    for (let k = i - 23; k <= i; k++) { pv += b[k]!.c * b[k]!.v; vv += b[k]!.v; }
    f.vwap_dist_24h = vv > 0 ? close / (pv / vv) - 1 : null;
    let bn = 0, sn = 0, has = false;
    for (let k = i - 23; k <= i; k++) if (b[k]!.bn !== undefined) { has = true; bn += b[k]!.bn!; sn += b[k]!.sn!; }
    f.cvd_24h = has && bn + sn > 0 ? (bn - sn) / (bn + sn) : null;
  }
  if (b[i]!.bn !== undefined) { const tot = b[i]!.bn! + b[i]!.sn!; f.flow_imb_1h = tot > 0 ? (b[i]!.bn! - b[i]!.sn!) / tot : null; }
  if (i >= 19) {
    const w = b.slice(i - 19, i + 1).map((x) => x.c);
    const m = w.reduce((a, x) => a + x, 0) / 20;
    const sd = Math.sqrt(w.reduce((a, x) => a + (x - m) ** 2, 0) / 20);
    f.boll_z_1h = sd > 0 ? (close - m) / sd : null;
  }
  f.macd_hist_1h = num((h1.macdHist[i]! / close) * 100);
  if (i >= 20) { let s = 0; for (let k = i - 20; k < i; k++) s += b[k]!.v; f.rvol_1h = s > 0 ? b[i]!.v / (s / 20) : null; }
  if (i >= 24) f.ret_1d = close / b[i - 24]!.c - 1;
  if (i >= 168) f.ret_7d = close / b[i - 168]!.c - 1;
  if (i >= 720) {
    f.ret_30d = close / b[i - 720]!.c - 1;
    let hi = 0; for (let k = i - 719; k <= i; k++) hi = Math.max(hi, b[k]!.h);
    f.dd_30d = close / hi - 1;
  }
  const btc = args.btc1h;
  if (btc) {
    const j = lastClosed(btc, t);
    if (j >= 168) f.btc_ret_7d = btc.bars[j]!.c / btc.bars[j - 168]!.c - 1;
    if (j >= 0 && Number.isFinite(btc.ema200[j]!)) {
      const a20 = btc.ema20[j]!, a50 = btc.ema50[j]!, a200 = btc.ema200[j]!;
      f.btc_trend = a20 > a50 && a50 > a200 ? 1 : a20 < a50 && a50 < a200 ? -1 : 0;
    }
  }
  return f;
}
