import type { Candle } from "@/domain/indicators";
import {
  QUADRANT_NAME,
  bollingerSqueeze,
  bollingerZ,
  cvdDivergence,
  cvdSinceUtcDay,
  flowImbalanceF,
  fundingZ,
  largePrintShare,
  macdHistPct,
  maxPain,
  oiQuadrant,
  overlaySignal,
  putCallRatio,
  reading,
  realisedVolPercentile,
  rvol,
  vwapDistanceAtr,
  washPumpFlag,
} from "@/domain/market-signals";
import { atrWilder, type FlowBar } from "@/domain/order-flow";
import type { SignalReading } from "@/domain/signals";

/**
 * Live values of the optional market signals, from public feeds only:
 * Kraken 1-minute flow bars and hourly candles (stored), Kraken Futures
 * public tickers, funding history, open interest and 15-minute candles,
 * Deribit option book summaries and the stored dealer-gamma snapshot.
 * Every value carries the time its source observed it. A feed that cannot be
 * read gives "unavailable" with the reason; nothing is ever filled in.
 */

const H = 3_600_000;
const FUT: Record<string, string> = { XBT: "PF_XBTUSD", BTC: "PF_XBTUSD", ETH: "PF_ETHUSD", SOL: "PF_SOLUSD" };
const FLOW_SET = new Set(["XBT/USDC", "ETH/USDC", "SOL/USDC", "XBT/USD", "ETH/USD", "SOL/USD"]);
const THIN_DEPTH_USD = 50_000;

const cache = new Map<string, { at: number; v: unknown }>();
async function cached<T>(key: string, ttlMs: number, f: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.v as T;
  const v = await f();
  cache.set(key, { at: Date.now(), v });
  return v;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { accept: "application/json", "user-agent": "tempagency.wtf" } });
  if (!res.ok) throw new Error(`${new URL(url).host} ${res.status}`);
  return (await res.json()) as T;
}

function baseOf(pair: string): string {
  return (pair.split("/")[0] ?? pair).toUpperCase();
}

async function flowBars(pair: string, now: number): Promise<FlowBar[] | null> {
  const p = FLOW_SET.has(pair) ? pair : `${baseOf(pair)}/USD`;
  if (!FLOW_SET.has(p)) return null;
  return cached(`flow:${p}`, 60_000, async () => {
    const { readFlowBars } = await import("@/lib/order-flow.server");
    const bars = await readFlowBars(p, now - 3 * H, now);
    return bars.length > 0 ? bars : null;
  });
}

async function hourly(pair: string, now: number): Promise<Candle[] | null> {
  return cached(`hourly:${pair}`, 5 * 60_000, async () => {
    const { readSeries } = await import("@/lib/probability.server");
    for (const p of [pair, `${baseOf(pair)}/USD`]) {
      const bars = await readSeries(p, 60, now - 96 * 24 * H);
      if (bars.length > 200 && now - bars.at(-1)!.t < 3 * H) return bars.map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? 0 }));
    }
    return null;
  });
}

interface FuturesPack {
  at: number;
  mark: number;
  fundingRates: number[];
  oi: { t: number; close: number }[];
  candles15: { t: number; h: number; l: number; c: number }[];
}

async function futures(asset: string): Promise<FuturesPack | null> {
  const sym = FUT[asset];
  if (!sym) return null;
  return cached(`fut:${sym}`, 5 * 60_000, async () => {
    const since = Math.floor(Date.now() / 1000) - 6 * 3600;
    const [t, f, oi, c] = await Promise.all([
      getJson<{ ticker?: { markPrice?: number; lastTime?: string } }>(`https://futures.kraken.com/derivatives/api/v3/tickers/${sym}`),
      getJson<{ rates?: { timestamp: string; relativeFundingRate: number }[] }>(`https://futures.kraken.com/derivatives/api/v3/historical-funding-rates?symbol=${sym}`),
      getJson<{ result?: { timestamp?: number[]; data?: string[][] } }>(`https://futures.kraken.com/api/charts/v1/analytics/${sym}/open-interest?interval=900&since=${since}`),
      getJson<{ candles?: { time: number; high: string; low: string; close: string }[] }>(`https://futures.kraken.com/api/charts/v1/trade/${sym}/15m?from=${since}`),
    ]);
    if (!t.ticker?.markPrice) return null;
    const ts = oi.result?.timestamp ?? [];
    return {
      at: t.ticker.lastTime ? Date.parse(t.ticker.lastTime) : Date.now(),
      mark: t.ticker.markPrice,
      fundingRates: (f.rates ?? []).map((r) => Number(r.relativeFundingRate)).filter(Number.isFinite),
      oi: ts.map((x, i) => ({ t: x * 1000, close: Number(oi.result!.data![i]![3]) })).filter((x) => Number.isFinite(x.close)),
      candles15: (c.candles ?? []).map((k) => ({ t: k.time, h: Number(k.high), l: Number(k.low), c: Number(k.close) })),
    };
  });
}

interface OptionsPack {
  at: number;
  index: number;
  rows: { strike: number; type: "call" | "put"; oi: number; expiryMs: number; iv: number | null }[];
}

async function options(asset: string): Promise<OptionsPack | null> {
  const cur = asset === "XBT" || asset === "BTC" ? "BTC" : asset === "ETH" ? "ETH" : null;
  if (!cur) return null;
  return cached(`opt:${cur}`, 5 * 60_000, async () => {
    const [bs, ix] = await Promise.all([
      getJson<{ result?: { instrument_name: string; open_interest: number; mark_iv: number | null }[] }>(`https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=${cur}&kind=option`),
      getJson<{ result?: { index_price: number } }>(`https://www.deribit.com/api/v2/public/get_index_price?index_name=${cur.toLowerCase()}_usd`),
    ]);
    const { parseOptionName } = await import("@/domain/dealer-gamma");
    const rows: OptionsPack["rows"] = [];
    for (const r of bs.result ?? []) {
      const p = parseOptionName(r.instrument_name);
      if (!p) continue;
      rows.push({ strike: p.strike, type: p.type, oi: Number(r.open_interest) || 0, expiryMs: p.expiryMs, iv: r.mark_iv === null ? null : Number(r.mark_iv) });
    }
    if (!ix.result?.index_price || rows.length === 0) return null;
    return { at: Date.now(), index: ix.result.index_price, rows };
  });
}

async function depthWithin1Pct(pair: string): Promise<{ usd: number; at: number } | null> {
  return cached(`depth:${pair}`, 60_000, async () => {
    const { assetPairs, publicGet } = await import("@/lib/kraken.server");
    const spec = (await assetPairs()).get(pair);
    if (!spec) return null;
    const raw = await publicGet<Record<string, { asks: [string, string, number][]; bids: [string, string, number][] }>>("Depth", { pair: spec.krakenName, count: "200" });
    const e = Object.values(raw)[0];
    const bid = Number(e?.bids?.[0]?.[0]);
    const ask = Number(e?.asks?.[0]?.[0]);
    if (!e || !(bid > 0) || !(ask > 0)) return null;
    const mid = (bid + ask) / 2;
    let usd = 0;
    for (const [p, v] of [...e.asks, ...e.bids]) {
      const px = Number(p);
      if (Math.abs(px / mid - 1) <= 0.01) usd += px * Number(v);
    }
    return { usd, at: Date.now() };
  });
}

const why = (e: unknown) => (e instanceof Error ? e.message.slice(0, 80) : "read failed");

/** One signal's live reading for a pair. */
export async function readMarketSignal(id: string, pair: string, now: number): Promise<SignalReading> {
  const asset = baseOf(pair);
  const K = "Kraken Trades (1-minute flow bars)";
  const KO = "Kraken hourly candles";
  const KF = "Kraken Futures";
  const DB = "Deribit";
  try {
    switch (id) {
      case "flow_imbalance":
      case "cvd":
      case "cvd_divergence":
      case "large_print_share": {
        const bars = await flowBars(pair, now);
        if (!bars) return reading(null, null, K, { note: "no stored flow bars for this pair" });
        const at = bars.at(-1)!.t + 60_000;
        if (now - at > 15 * 60_000) return reading(null, null, K, { note: "flow bars are more than 15 minutes old" });
        if (id === "flow_imbalance") return reading(flowImbalanceF(bars), at, K, { n: Math.min(15, bars.length) });
        if (id === "cvd") return reading(cvdSinceUtcDay(bars), at, K);
        if (id === "cvd_divergence") return reading(cvdDivergence(bars), at, K, { n: Math.min(120, bars.length) });
        const share = largePrintShare(bars);
        return reading(share === null ? null : share * 100, at, K, { n: Math.min(60, bars.length), ...(share === null ? { note: "no large-print sizes stored yet: bars record them from the next published version" } : {}) });
      }
      case "rvol":
      case "vwap_distance":
      case "bollinger_z":
      case "bollinger_squeeze":
      case "fibonacci_distance_pct":
      case "ichimoku_cloud_position":
      case "macd_hist":
      case "rv_regime":
      case "wash_pump_guard": {
        const bars = await hourly(pair, now);
        if (!bars) return reading(null, null, KO, { note: "no current hourly candles stored" });
        // Completed hours only: the forming one is dropped.
        const done = bars.filter((b) => b.t + H <= now);
        if (done.length === 0) return reading(null, null, KO, { note: "no completed hour" });
        const at = done.at(-1)!.t + H;
        const closes = done.map((b) => b.c);
        if (id === "fibonacci_distance_pct" || id === "ichimoku_cloud_position") {
          if (now - at > 3 * H) return reading(null, null, KO, { note: "closed hourly candles are stale" });
          const value = overlaySignal(id, done);
          return reading(value, at, KO, { n: Math.min(id === "fibonacci_distance_pct" ? 120 : 78, done.length), ...(value === null ? { note: "no confirmed swing leg or insufficient valid cloud history" } : {}) });
        }
        if (id === "rvol") return reading(rvol(done), at, KO, { n: 50 });
        if (id === "vwap_distance") return reading(vwapDistanceAtr(done), at, KO);
        if (id === "bollinger_z") return reading(bollingerZ(closes), at, KO, { n: 20 });
        if (id === "bollinger_squeeze") return reading(bollingerSqueeze(closes), at, KO, { n: 120 });
        if (id === "macd_hist") return reading(macdHistPct(closes), at, KO);
        if (id === "rv_regime") return reading(realisedVolPercentile(closes), at, KO, { n: 90 });
        const last = done.at(-1)!;
        const depth = await depthWithin1Pct(pair).catch(() => null);
        const flag = washPumpFlag({ rvol: rvol(done), movePrice: last.c - last.o, atr: atrWilder(done, 14), depthUsd: depth?.usd ?? null, thinDepthUsd: THIN_DEPTH_USD });
        return reading(flag, at, `${KO} + Kraken Depth`, flag === 1 ? { note: "unusual volume or move for the depth" } : {});
      }
      case "funding_z":
      case "basis_bps":
      case "oi_long_liquidation":
      case "liquidation_cascade": {
        const f = await futures(asset);
        if (!f) return reading(null, null, KF, { note: `no Kraken perpetual for ${asset}` });
        if (id === "funding_z") return reading(fundingZ(f.fundingRates), f.at, `${KF} funding history`, { n: Math.min(720, f.fundingRates.length) });
        if (id === "basis_bps") {
          const { spotMarkCents } = await import("@/lib/kraken-board.server");
          const cents = await spotMarkCents(FLOW_SET.has(pair) ? pair : `${asset}/USD`);
          return reading(cents === null ? null : ((f.mark - cents / 100) / (cents / 100)) * 10_000, f.at, `${KF} mark + Kraken spot bid`);
        }
        if (id === "oi_long_liquidation") {
          const oiNow = f.oi.at(-1);
          const oiThen = f.oi.find((x) => x.t >= (oiNow?.t ?? 0) - H);
          const cNow = f.candles15.at(-1);
          const cThen = f.candles15.find((x) => x.t >= (cNow?.t ?? 0) - H);
          if (!oiNow || !oiThen || !cNow || !cThen || oiThen === oiNow) return reading(null, null, KF, { note: "not enough open-interest history" });
          const q = oiQuadrant(cNow.c - cThen.c, oiNow.close - oiThen.close);
          return reading(q === null ? null : q === 4 ? 1 : 0, oiNow.t, `${KF} open interest + 15 m candles`, q === null ? {} : { note: QUADRANT_NAME[q] });
        }
        const oiNow = f.oi.at(-1);
        const oiThen = f.oi.at(-2);
        const c = f.candles15;
        const atr = atrWilder(c, 14);
        if (!oiNow || !oiThen || c.length < 16 || atr === null) return reading(null, null, KF, { note: "not enough 15-minute history" });
        const { liquidationCascade } = await import("@/domain/liquidation-clusters");
        const { spreadHistoryFor } = await import("@/lib/analysis-store.server");
        const history = await spreadHistoryFor(asset);
        const spreadNow = history.at(-1) ?? null;
        const flag = liquidationCascade({
          oiThen: oiThen.close,
          oiNow: oiNow.close,
          ret15mAbs: Math.abs(c.at(-1)!.c - c.at(-2)!.c),
          atr15m: atr,
          spreadNow,
          spreadHistory: history.slice(0, -1),
        });
        return reading(flag, oiNow.t, `${KF} open interest + 15 m candles + stored spreads`, flag === null ? { note: "spread history is still too short to check the 3× median leg" } : {});
      }
      case "gex":
      case "gamma_flip_distance": {
        const cur = asset === "XBT" || asset === "BTC" ? "BTC" : asset === "ETH" ? "ETH" : null;
        if (!cur) return reading(null, null, DB, { note: `no options feed for ${asset}` });
        const { latestDealerGamma } = await import("@/lib/dealer-gamma.server");
        const g = await latestDealerGamma(cur);
        if (!g || now - g.observedAt > 30 * 60_000) return reading(null, null, `${DB} (stored snapshot)`, { note: "no dealer-gamma snapshot in the last 30 minutes" });
        if (id === "gex") return reading(g.totalGex / 1e6, g.observedAt, `${DB} (stored snapshot, assumed dealer sign)`, { n: g.instruments });
        return reading(g.zeroGamma === null ? null : ((g.indexPrice - g.zeroGamma) / g.indexPrice) * 100, g.observedAt, `${DB} (stored snapshot)`, g.zeroGamma === null ? { note: "no zero-gamma level in range" } : {});
      }
      case "max_pain_distance":
      case "put_call":
      case "iv_rv": {
        const o = await options(asset);
        if (!o) return reading(null, null, DB, { note: `no options feed for ${asset}` });
        if (id === "put_call") return reading(putCallRatio(o.rows), o.at, `${DB} open interest`, { n: o.rows.length });
        const expiries = [...new Set(o.rows.map((r) => r.expiryMs))].filter((e) => e > now).sort((a, b) => a - b);
        if (id === "max_pain_distance") {
          const next = expiries[0];
          const mp = next === undefined ? null : maxPain(o.rows.filter((r) => r.expiryMs === next));
          return reading(mp === null ? null : ((o.index - mp) / o.index) * 100, o.at, `${DB} nearest expiry`, mp === null ? {} : { note: `max pain $${mp.toLocaleString()}` });
        }
        const target = expiries.reduce<number | null>((b, e) => (b === null || Math.abs(e - now - 7 * 24 * H) < Math.abs(b - now - 7 * 24 * H) ? e : b), null);
        const atm = o.rows.filter((r) => r.expiryMs === target && r.iv !== null).sort((a, b) => Math.abs(a.strike - o.index) - Math.abs(b.strike - o.index))[0];
        const bars = await hourly(pair, now);
        if (!atm || !bars) return reading(null, null, `${DB} + ${KO}`, { note: !atm ? "no at-the-money implied vol" : "no hourly candles" });
        const closes = bars.slice(-169).map((b) => b.c);
        const lr = closes.slice(1).map((c, i) => Math.log(c / closes[i]!));
        const m = lr.reduce((s, x) => s + x, 0) / lr.length;
        const rv = Math.sqrt(lr.reduce((s, x) => s + (x - m) ** 2, 0) / (lr.length - 1)) * Math.sqrt(8760) * 100;
        return reading(atm.iv! - rv, o.at, `${DB} ATM mark IV + ${KO} 7 d realised`);
      }
      case "spoof_guard": {
        const { snapshotsFor } = await import("@/lib/analysis-store.server");
        const { spoofFromSnapshots } = await import("@/domain/book-depth");
        const snaps = await snapshotsFor(asset);
        const spoof = spoofFromSnapshots(snaps);
        const at = snaps.at(-1)?.at ?? null;
        return reading(spoof.value, spoof.value === null ? null : at, "consecutive Kraken Depth snapshots", { note: spoof.detail });
      }
      default:
        return reading(null, null, "none", { note: `${id}: unknown signal` });
    }
  } catch (e) {
    return reading(null, null, id, { note: why(e) });
  }
}
