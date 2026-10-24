import { z } from "zod";

import { modelProbability, normalCdf, realisedVolatility } from "./pricing";

/**
 * Kalshi Event Edge: crypto threshold event contracts (KXBTCD, KXETHD, KXSOLD).
 *
 * Model: the contract settles on the 60-second average of the CF Benchmarks
 * Real Time Index at the close. We treat that as a terminal price and use the
 * zero-drift lognormal probability already used for Polymarket terminal
 * questions: P(S_T > K) = N(d2), d2 = (ln(S/K) - sigma^2 T / 2) / (sigma sqrt T),
 * sigma = annualised realised volatility of Kraken hourly closes.
 * Kraken's price is not the CF index: that basis is a known model error.
 *
 * Fees: Kalshi's published fee schedule, taker fee = round up(M x 0.07 x C x P x (1 - P)),
 * rounded up to a centicent ($0.0001); M is the series fee multiplier.
 *
 * Sizing: capped fractional Kelly for a contract that pays $1: f* = (p - c) / (1 - c),
 * c = price plus fee per contract. Never more than the per-trade stake.
 */

export const KALSHI_TAKER_FEE_RATE = 0.07;
export const EVENT_SERIES = [
  { series: "KXBTCD", asset: "BTC", pair: "XBT/USD" },
  { series: "KXETHD", asset: "ETH", pair: "ETH/USD" },
  { series: "KXSOLD", asset: "SOL", pair: "SOL/USD" },
] as const;

export const eventEdgeParamsSchema = z
  .object({
    /** Minimum edge after fees, percentage points of probability. */
    edge_floor_pts: z.number().min(1).max(50).default(5),
    /** Share of the full Kelly stake. */
    kelly_fraction: z.number().min(0.05).max(0.5).default(0.25),
    /** Bankroll the Kelly fraction is taken from, dollars. */
    bankroll_usd: z.number().min(10).max(1_000_000).default(100),
    max_stake_usd: z.number().min(1).max(1000).default(6),
    daily_cap_usd: z.number().min(1).max(10_000).default(24),
    min_hours_left: z.number().min(0.25).max(48).default(1),
    max_hours_left: z.number().min(0.5).max(72).default(24),
    vol_lookback_hours: z.number().int().min(24).max(720).default(168),
    /** Skip lottery tickets and near-certainties. */
    min_price_cents: z.number().int().min(1).max(50).default(5),
    max_price_cents: z.number().int().min(50).max(99).default(95),
    /** Most bid-ask spread accepted, cents. */
    max_spread_cents: z.number().int().min(1).max(50).default(5),
    /** Slippage allowance subtracted from the edge, cents per contract. */
    slippage_cents: z.number().min(0).max(10).default(1),
    /**
     * App-managed stop: sell YES if its bid falls this % below the entry price.
     * Required (above 0) on save: every trade has a stop. The most a contract
     * can lose is its cost. Default 50% until the holder sets their own.
     */
    stop_loss_pct: z.number().min(0).max(90).default(50),
    /** Backtest only: hours before the close the replay enters. */
    backtest_lead_hours: z.number().int().min(1).max(24).default(2),
  })
  .refine((p) => p.max_hours_left > p.min_hours_left, { message: "max hours left must be above min hours left", path: ["max_hours_left"] })
  .refine((p) => p.daily_cap_usd >= p.max_stake_usd, { message: "daily cap must be at least the stake", path: ["daily_cap_usd"] });

export type EventEdgeParams = z.infer<typeof eventEdgeParamsSchema>;
export const EVENT_EDGE_DEFAULTS: EventEdgeParams = eventEdgeParamsSchema.parse({});

export function readEventEdgeParams(raw: unknown): EventEdgeParams {
  const r = eventEdgeParamsSchema.safeParse(raw ?? {});
  return r.success ? r.data : EVENT_EDGE_DEFAULTS;
}

export interface EventMarketSpec {
  readonly strikeType: string;
  readonly floor: number | null;
  readonly cap: number | null;
}

/** Model probability the contract resolves YES, or null when it cannot be priced. */
export function priceEventMarket(m: EventMarketSpec, spot: number, sigma: number, hoursLeft: number): number | null {
  const t = hoursLeft / 8760;
  if (!(spot > 0) || !(sigma > 0) || !(t > 0)) return null;
  if (m.strikeType === "greater" && m.floor) return modelProbability({ spot, strike: m.floor, sigma, tYears: t, direction: "above" });
  if (m.strikeType === "less" && m.cap) return modelProbability({ spot, strike: m.cap, sigma, tYears: t, direction: "below" });
  if (m.strikeType === "between" && m.floor && m.cap && m.cap > m.floor) {
    const d2 = (k: number) => (Math.log(spot / k) - 0.5 * sigma * sigma * t) / (sigma * Math.sqrt(t));
    return Math.max(0, normalCdf(d2(m.floor)) - normalCdf(d2(m.cap)));
  }
  return null;
}

/** Kalshi taker fee for an order, dollars, rounded up to $0.0001. */
export function kalshiTakerFee(price: number, contracts: number, multiplier = 1): number {
  const raw = multiplier * KALSHI_TAKER_FEE_RATE * contracts * price * (1 - price);
  return Math.ceil(raw * 10_000 - 1e-9) / 10_000;
}

/** Annualised realised vol from hourly closes. */
export function hourlySigma(closes: readonly number[]): number | null {
  return realisedVolatility(closes, 8760);
}

export type EventAction = "buy_yes" | "buy_no" | "stand_aside";

export interface EventDecision {
  readonly action: EventAction;
  readonly reason: string;
  readonly pYes: number | null;
  /** Price paid per contract for the chosen side, dollars. */
  readonly price: number | null;
  readonly feePerContract: number | null;
  /** Probability minus all-in cost (price, fee, slippage), points. */
  readonly edgePts: number | null;
  readonly kellyFull: number | null;
  readonly contracts: number;
  readonly costUsd: number;
}

const aside = (reason: string, extra: Partial<EventDecision> = {}): EventDecision => ({
  action: "stand_aside",
  reason,
  pYes: null,
  price: null,
  feePerContract: null,
  edgePts: null,
  kellyFull: null,
  contracts: 0,
  costUsd: 0,
  ...extra,
});

/**
 * The decision for one market at one moment. `yesAsk` / `yesBid` in dollars;
 * buying NO costs 1 - yesBid. `roomUsd` is what is left of the daily cap.
 */
export function decideEventMarket(args: {
  readonly pYes: number | null;
  readonly yesAsk: number | null;
  readonly yesBid: number | null;
  readonly hoursLeft: number;
  readonly feeMultiplier: number;
  readonly params: EventEdgeParams;
  readonly roomUsd: number;
}): EventDecision {
  const { pYes, yesAsk, yesBid, hoursLeft, feeMultiplier, params: p, roomUsd } = args;
  if (hoursLeft < p.min_hours_left || hoursLeft > p.max_hours_left) return aside(`${hoursLeft.toFixed(1)}h to the close is outside ${p.min_hours_left}-${p.max_hours_left}h`);
  if (pYes === null) return aside("unpriced: no spot, volatility or supported strike");
  if (yesAsk !== null && yesBid !== null && yesAsk > 0 && yesBid > 0 && Math.round((yesAsk - yesBid) * 100) > p.max_spread_cents) {
    return aside(`spread ${Math.round((yesAsk - yesBid) * 100)}c is above ${p.max_spread_cents}c`, { pYes });
  }
  const sides: { action: "buy_yes" | "buy_no"; p: number; price: number }[] = [];
  if (yesAsk !== null && yesAsk > 0 && yesAsk < 1) sides.push({ action: "buy_yes", p: pYes, price: yesAsk });
  if (yesBid !== null && yesBid > 0 && yesBid < 1) sides.push({ action: "buy_no", p: 1 - pYes, price: 1 - yesBid });
  if (sides.length === 0) return aside("no quote on either side", { pYes });
  const slip = p.slippage_cents / 100;
  const scored = sides
    .filter((s) => s.price * 100 >= p.min_price_cents && s.price * 100 <= p.max_price_cents)
    .map((s) => {
      const fee = kalshiTakerFee(s.price, 1, feeMultiplier);
      const cost = s.price + fee;
      return { ...s, fee, cost, edge: s.p - cost - slip };
    })
    .sort((a, b) => b.edge - a.edge);
  const best = scored[0];
  if (!best) return aside(`price outside ${p.min_price_cents}-${p.max_price_cents}c`, { pYes });
  const edgePts = Math.round(best.edge * 10_000) / 100;
  const base = { pYes, price: best.price, feePerContract: best.fee, edgePts };
  if (edgePts < p.edge_floor_pts) return aside(`edge ${edgePts} pts after fees is below the ${p.edge_floor_pts} pt floor`, base);
  const kellyFull = (best.p - best.cost) / (1 - best.cost);
  const stake = Math.min(p.kelly_fraction * kellyFull * p.bankroll_usd, p.max_stake_usd, roomUsd);
  // The fee is charged on the whole order; re-check the count with the exact order fee.
  let contracts = Math.floor(stake / best.cost);
  while (contracts > 0 && contracts * best.price + kalshiTakerFee(best.price, contracts, feeMultiplier) > stake + 1e-9) contracts--;
  if (contracts < 1) return aside(roomUsd < best.cost ? "daily cap used up" : `Kelly stake $${stake.toFixed(2)} buys less than one contract`, { ...base, kellyFull });
  const costUsd = Math.round((contracts * best.price + kalshiTakerFee(best.price, contracts, feeMultiplier)) * 10_000) / 10_000;
  return { action: best.action, reason: `edge ${edgePts} pts after fees`, ...base, kellyFull, contracts, costUsd };
}

/** One settled market with its hourly quotes before the close: [end_ms, yes_bid, yes_ask]. */
export interface SettledSample {
  readonly ticker: string;
  readonly asset: string;
  readonly spec: EventMarketSpec;
  readonly closeMs: number;
  readonly result: "yes" | "no";
  readonly feeMultiplier: number;
  readonly quotes: readonly (readonly [number, number | null, number | null])[];
}

export interface HourBar {
  readonly t: number;
  readonly c: number;
}

export interface EventBacktestTrade {
  readonly ticker: string;
  readonly asset: string;
  readonly openedAt: number;
  readonly closedAt: number;
  readonly side: "yes" | "no";
  readonly price: number;
  readonly contracts: number;
  readonly costUsd: number;
  readonly pnlUsd: number;
  readonly exit: "settled" | "stop";
}

export interface EventBacktest {
  readonly markets: number;
  readonly priced: number;
  readonly trades: readonly EventBacktestTrade[];
  /** Brier score of the model and of the market's mid on every priced market, lower is better. */
  readonly brierModel: number | null;
  readonly brierMarket: number | null;
  readonly fromMs: number | null;
  readonly toMs: number | null;
  readonly standAside: Record<string, number>;
}

/** Index of the last hourly bar that closed at or before t (bars are keyed by their open). */
function lastClosedIndex(bars: readonly HourBar[], t: number): number {
  let lo = 0;
  let hi = bars.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid]!.t + 3_600_000 <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/**
 * Point-in-time replay: at `backtest_lead_hours` before each close, spot and
 * volatility come only from hourly candles that had already closed, the price
 * is that hour's Kalshi quote, and the outcome is Kalshi's settled result.
 */
export function backtestEventEdge(samples: readonly SettledSample[], bars: Record<string, readonly HourBar[]>, p: EventEdgeParams): EventBacktest {
  const trades: EventBacktestTrade[] = [];
  const standAside: Record<string, number> = {};
  const spentByDay = new Map<string, number>();
  let bm = 0;
  let bk = 0;
  let nb = 0;
  let priced = 0;
  const sorted = [...samples].sort((a, b) => a.closeMs - b.closeMs);
  for (const s of sorted) {
    const entryAt = s.closeMs - p.backtest_lead_hours * 3_600_000;
    const q = s.quotes.find((x) => Math.abs(x[0] - entryAt) < 30 * 60_000);
    const series = bars[s.asset];
    if (!q || !series) {
      standAside["no quote at entry"] = (standAside["no quote at entry"] ?? 0) + 1;
      continue;
    }
    const i = lastClosedIndex(series, entryAt);
    if (i < p.vol_lookback_hours) {
      standAside["no price history at entry"] = (standAside["no price history at entry"] ?? 0) + 1;
      continue;
    }
    const closes = series.slice(i - p.vol_lookback_hours, i + 1).map((b) => b.c);
    const sigma = hourlySigma(closes);
    const pYes = sigma ? priceEventMarket(s.spec, series[i]!.c, sigma, p.backtest_lead_hours) : null;
    const [, bid, ask] = q;
    const outcome = s.result === "yes" ? 1 : 0;
    if (pYes !== null && bid !== null && ask !== null && ask > 0) {
      priced++;
      nb++;
      bm += (pYes - outcome) ** 2;
      bk += ((bid + ask) / 2 - outcome) ** 2;
    }
    const day = new Date(s.closeMs).toISOString().slice(0, 10);
    const room = p.daily_cap_usd - (spentByDay.get(day) ?? 0);
    const d = decideEventMarket({ pYes, yesAsk: ask, yesBid: bid, hoursLeft: p.backtest_lead_hours, feeMultiplier: s.feeMultiplier, params: p, roomUsd: room });
    if (d.action === "stand_aside") {
      const key = d.reason.replace(/[\d.]+/g, "#");
      standAside[key] = (standAside[key] ?? 0) + 1;
      continue;
    }
    spentByDay.set(day, (spentByDay.get(day) ?? 0) + d.costUsd);
    const side = d.action === "buy_yes" ? "yes" : "no";
    let exit: "settled" | "stop" = "settled";
    let proceeds = (side === s.result ? 1 : 0) * d.contracts;
    let closedAt = s.closeMs;
    if (p.stop_loss_pct > 0) {
      const stopAt = d.price! * (1 - p.stop_loss_pct / 100);
      for (const [t, b, a] of s.quotes) {
        if (t <= entryAt) continue;
        // What our side sells for: YES at the yes bid, NO at 1 - yes ask.
        const sellPx = side === "yes" ? b : a === null ? null : 1 - a;
        if (sellPx !== null && sellPx <= stopAt) {
          exit = "stop";
          closedAt = t;
          proceeds = d.contracts * sellPx - kalshiTakerFee(sellPx, d.contracts, s.feeMultiplier);
          break;
        }
      }
    }
    trades.push({
      ticker: s.ticker,
      asset: s.asset,
      openedAt: entryAt,
      closedAt,
      side,
      price: d.price!,
      contracts: d.contracts,
      costUsd: d.costUsd,
      pnlUsd: Math.round((proceeds - d.costUsd) * 10_000) / 10_000,
      exit,
    });
  }
  return {
    markets: samples.length,
    priced,
    trades,
    brierModel: nb > 0 ? Math.round((bm / nb) * 10_000) / 10_000 : null,
    brierMarket: nb > 0 ? Math.round((bk / nb) * 10_000) / 10_000 : null,
    fromMs: sorted[0]?.closeMs ?? null,
    toMs: sorted.at(-1)?.closeMs ?? null,
    standAside,
  };
}

/** Kalshi's event ticker for the 5pm ET daily close of a series on a UTC date: KXBTCD-26OCT2017. */
export function dailyEventTicker(series: string, dayUtc: Date): string {
  const mon = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"][dayUtc.getUTCMonth()]!;
  const yy = String(dayUtc.getUTCFullYear() % 100).padStart(2, "0");
  const dd = String(dayUtc.getUTCDate()).padStart(2, "0");
  return `${series}-${yy}${mon}${dd}17`;
}

/** Up to `max` strikes within +/- pct of a reference price, evenly thinned. */
export function nearStrikes<T extends { strike: number }>(markets: readonly T[], spot: number, pct: number, max: number): T[] {
  const near = markets.filter((m) => Math.abs(m.strike / spot - 1) <= pct / 100).sort((a, b) => a.strike - b.strike);
  if (near.length <= max) return near;
  const step = near.length / max;
  return Array.from({ length: max }, (_, i) => near[Math.floor(i * step)]!);
}
