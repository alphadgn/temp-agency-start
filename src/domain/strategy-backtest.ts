import { emaSeries, rsi } from "./indicators";
import { atr, cappedLeverage, liquidationPrice, perpsSignal, planPerpsEntry, type PerpsParams } from "./kalshi-perps";
import type { PullbackParams } from "./pullback";
import type { ShortParams } from "./short";

/**
 * Backtests of the Short (paper) and Kalshi Perps strategies over stored
 * candles. Pure. A BACKTEST is a simulation, not a trading record: entries
 * fill at the bar close, exits at the stop / target / liquidation level when
 * the bar's range touches it (the stop is assumed hit first when both are
 * touched in one bar), fees on both sides. It never mixes with real or paper
 * results.
 */

export interface Bar {
  readonly t: number;
  readonly o: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
}

export interface SimTrade {
  readonly pair: string;
  readonly side: "long" | "short";
  readonly openedAt: number;
  readonly closedAt: number;
  readonly entry: number;
  readonly exit: number;
  readonly pnlUsd: number;
  readonly reason: "stop" | "target" | "trailing" | "max_hold" | "liquidated" | "end";
}

export interface BacktestSummary {
  readonly trades: number;
  readonly wins: number;
  readonly winRate: number | null;
  readonly netPnlUsd: number;
  readonly maxDrawdownUsd: number;
  readonly equity: readonly { t: number; usd: number }[];
  readonly fromMs: number | null;
  readonly toMs: number | null;
  readonly byPair: Readonly<Record<string, { trades: number; netPnlUsd: number }>>;
  readonly reasons: Readonly<Record<string, number>>;
  readonly assumptions: readonly string[];
}

export function summarize(trades: readonly SimTrade[], assumptions: readonly string[], fromMs: number | null, toMs: number | null): BacktestSummary {
  const sorted = [...trades].sort((a, b) => a.closedAt - b.closedAt);
  let eq = 0;
  let peak = 0;
  let maxDd = 0;
  const equity: { t: number; usd: number }[] = [];
  const byPair: Record<string, { trades: number; netPnlUsd: number }> = {};
  const reasons: Record<string, number> = {};
  for (const t of sorted) {
    eq += t.pnlUsd;
    peak = Math.max(peak, eq);
    maxDd = Math.max(maxDd, peak - eq);
    equity.push({ t: t.closedAt, usd: Math.round(eq * 100) / 100 });
    const bp = (byPair[t.pair] ??= { trades: 0, netPnlUsd: 0 });
    bp.trades += 1;
    bp.netPnlUsd = Math.round((bp.netPnlUsd + t.pnlUsd) * 100) / 100;
    reasons[t.reason] = (reasons[t.reason] ?? 0) + 1;
  }
  const wins = sorted.filter((t) => t.pnlUsd > 0).length;
  return {
    trades: sorted.length,
    wins,
    winRate: sorted.length ? wins / sorted.length : null,
    netPnlUsd: Math.round(eq * 100) / 100,
    maxDrawdownUsd: Math.round(maxDd * 100) / 100,
    equity,
    fromMs,
    toMs,
    byPair,
    reasons,
    assumptions,
  };
}

/** Short (paper) over one pair's bars, with its own entry rule and exits. */
export function simulateShort(pair: string, bars: readonly Bar[], p: ShortParams, feeRate: number): SimTrade[] {
  const lookback = Math.max(5, Math.round((p.mean_lookback_hours * 60) / p.candle_interval_minutes));
  const maxBars = p.max_hold_hours === null ? Infinity : Math.max(1, Math.round((p.max_hold_hours * 60) / p.candle_interval_minutes));
  const out: SimTrade[] = [];
  let i = Math.max(lookback, p.rsi_period + 1);
  while (i < bars.length - 1) {
    const window = bars.slice(i - lookback, i).map((b) => b.c);
    const mean = window.reduce((s, x) => s + x, 0) / window.length;
    const close = bars[i]!.c;
    const premium = ((close - mean) / mean) * 100;
    const r = p.rsi_enter_above < 100 ? rsi(bars.slice(Math.max(0, i + 1 - p.rsi_period * 6), i + 1).map((b) => b.c), p.rsi_period) : null;
    const byPremium = premium >= p.entry_pct;
    const byRsi = r !== null && r >= p.rsi_enter_above;
    const enter = p.entry_logic === "and" && p.rsi_enter_above < 100 ? byPremium && byRsi : byPremium || byRsi;
    if (!enter) {
      i += 1;
      continue;
    }
    const entry = close;
    const qty = p.stake_usd / entry;
    let stop = entry * (1 + p.stop_loss_pct / 100);
    const target = entry * (1 - p.take_profit_pct / 100);
    let low = entry;
    let j = i + 1;
    let exit: number | null = null;
    let reason: SimTrade["reason"] = "end";
    for (; j < bars.length; j++) {
      const b = bars[j]!;
      if (b.h >= stop) {
        exit = stop;
        reason = stop < entry * (1 + p.stop_loss_pct / 100) - 1e-9 ? "trailing" : "stop";
        break;
      }
      if (b.l <= target) {
        exit = target;
        reason = "target";
        break;
      }
      low = Math.min(low, b.l);
      if (p.trailing_stop_pct !== null) stop = Math.min(stop, low * (1 + p.trailing_stop_pct / 100));
      if (j - i >= maxBars) {
        const net = ((entry - b.c) / entry) * 100 - 2 * feeRate * 100 - p.slippage_bps / 100;
        if (p.force_exit_at_max_hold || net >= p.min_profit_pct) {
          exit = b.c;
          reason = "max_hold";
          break;
        }
      }
    }
    if (exit === null) {
      exit = bars[bars.length - 1]!.c;
      j = bars.length - 1;
    }
    const pnl = qty * (entry - exit) - feeRate * qty * (entry + exit);
    out.push({ pair, side: "short", openedAt: bars[i]!.t, closedAt: bars[Math.min(j, bars.length - 1)]!.t, entry, exit, pnlUsd: Math.round(pnl * 100) / 100, reason });
    i = j + 1;
  }
  return out;
}

/** Kalshi Perps over one pair's bars: EMA cross + RSI entries, ATR stop/target, leverage, liquidation and funding. */
export function simulatePerps(pair: string, bars: readonly Bar[], p: PerpsParams): SimTrade[] {
  const L = cappedLeverage(p.leverage);
  const maxBars = Math.max(1, Math.round((p.max_hold_hours * 60) / p.candle_interval_minutes));
  const warm = Math.max(p.ema_slow + 2, p.rsi_period + 1, p.atr_period + 1);
  const closes = bars.map((b) => b.c);
  const fastS = emaSeries(closes, p.ema_fast);
  const slowS = emaSeries(closes, p.ema_slow);
  const out: SimTrade[] = [];
  let i = warm;
  while (i < bars.length - 1) {
    const f1 = fastS[i], s1 = slowS[i], f0 = fastS[i - 1], s0 = slowS[i - 1];
    const crossed = f1 != null && s1 != null && f0 != null && s0 != null && ((f0 <= s0 && f1 > s1) || (f0 >= s0 && f1 < s1));
    if (!crossed) {
      i += 1;
      continue;
    }
    const recent = bars.slice(Math.max(0, i - Math.max(p.ema_slow * 4, p.atr_period * 4)), i + 1);
    const sig = perpsSignal(recent, p);
    const a = atr(recent, p.atr_period);
    if (!sig.side || a === null || !(a > 0)) {
      i += 1;
      continue;
    }
    const entry = bars[i]!.c;
    const plan = planPerpsEntry({ side: sig.side, entry, atr: a, params: p, fundingRatePct8h: p.assumed_funding_pct_8h });
    if (!plan.ok) {
      i += 1;
      continue;
    }
    const dir = sig.side === "long" ? 1 : -1;
    const liq = liquidationPrice(entry, sig.side, L, p.maintenance_margin_rate);
    let exit: number | null = null;
    let reason: SimTrade["reason"] = "end";
    let j = i + 1;
    for (; j < bars.length; j++) {
      const b = bars[j]!;
      const adverse = dir === 1 ? b.l : b.h;
      const favourable = dir === 1 ? b.h : b.l;
      const gapThroughStop = dir === 1 ? b.o <= plan.stop : b.o >= plan.stop;
      const liqHit = dir === 1 ? adverse <= liq : adverse >= liq;
      const stopHit = dir === 1 ? adverse <= plan.stop : adverse >= plan.stop;
      if (gapThroughStop && liqHit) {
        exit = liq;
        reason = "liquidated";
        break;
      }
      if (stopHit) {
        exit = gapThroughStop ? b.o : plan.stop;
        reason = "stop";
        break;
      }
      if (plan.target !== null && (dir === 1 ? favourable >= plan.target : favourable <= plan.target)) {
        exit = plan.target;
        reason = "target";
        break;
      }
      if (j - i >= maxBars) {
        exit = b.c;
        reason = "max_hold";
        break;
      }
    }
    if (exit === null) {
      exit = bars[bars.length - 1]!.c;
      j = bars.length - 1;
    }
    const closedAt = bars[Math.min(j, bars.length - 1)]!.t;
    const holdHours = (closedAt - bars[i]!.t) / 3_600_000;
    const funding = plan.notionalUsd * (p.assumed_funding_pct_8h / 100) * (holdHours / 8) * dir;
    let pnl = plan.qty * (exit - entry) * dir - p.fee_rate * plan.qty * (entry + exit) - funding;
    // Isolated margin: a position can never lose more than its margin plus fees.
    pnl = Math.max(pnl, -(p.margin_usd + p.fee_rate * plan.qty * (entry + exit)));
    out.push({ pair, side: sig.side, openedAt: bars[i]!.t, closedAt, entry, exit, pnlUsd: Math.round(pnl * 100) / 100, reason });
    i = j + 1;
  }
  return out;
}

/** The Re-entry rule replayed on candles: the long mirror of the Short replay. */
export interface ReentrySim {
  readonly mean_lookback_hours: number;
  readonly candle_interval_minutes: number;
  /** Dip below the mean that opens a buy, %. */
  readonly entry_pct: number;
  /** RSI at or below this also opens a buy; 0 = off. */
  readonly rsi_buy_below: number;
  readonly rsi_period: number;
  readonly entry_logic: "or" | "and";
  readonly stop_loss_pct: number;
  readonly take_profit_pct: number;
  readonly trailing_stop_pct: number | null;
  readonly max_hold_hours: number | null;
  readonly min_profit_pct: number;
  readonly force_exit_at_max_hold: boolean;
  readonly slippage_bps: number;
  readonly stake_usd: number;
}

export const REENTRY_SIM_DEFAULTS: ReentrySim = {
  mean_lookback_hours: 20, candle_interval_minutes: 60, entry_pct: 1.5, rsi_buy_below: 30, rsi_period: 14, entry_logic: "or",
  stop_loss_pct: 5, take_profit_pct: 3, trailing_stop_pct: null, max_hold_hours: null, min_profit_pct: 0.3, force_exit_at_max_hold: false,
  slippage_bps: 50, stake_usd: 6,
};

export function simulateReentry(pair: string, bars: readonly Bar[], p: ReentrySim, feeRate: number): SimTrade[] {
  const lookback = Math.max(5, Math.round((p.mean_lookback_hours * 60) / p.candle_interval_minutes));
  const maxBars = p.max_hold_hours === null ? Infinity : Math.max(1, Math.round((p.max_hold_hours * 60) / p.candle_interval_minutes));
  const out: SimTrade[] = [];
  let sum = 0;
  for (let k = 0; k < lookback && k < bars.length; k++) sum += bars[k]!.c;
  let i = Math.max(lookback, p.rsi_period + 1);
  // Rolling sum of the previous `lookback` closes.
  sum = 0;
  for (let k = i - lookback; k < i; k++) sum += bars[k]!.c;
  let at = i;
  const advanceTo = (to: number) => {
    while (at < to) { sum += bars[at]!.c - bars[at - lookback]!.c; at++; }
  };
  while (i < bars.length - 1) {
    advanceTo(i);
    const mean = sum / lookback;
    const close = bars[i]!.c;
    const dip = ((mean - close) / close) * 100;
    const r = p.rsi_buy_below > 0 ? rsi(bars.slice(Math.max(0, i + 1 - p.rsi_period * 6), i + 1).map((b) => b.c), p.rsi_period) : null;
    const byDip = dip >= p.entry_pct;
    const byRsi = r !== null && r <= p.rsi_buy_below;
    const enter = p.entry_logic === "and" && p.rsi_buy_below > 0 ? byDip && byRsi : byDip || byRsi;
    if (!enter) { i += 1; continue; }
    const entry = close;
    const qty = p.stake_usd / entry;
    const firstStop = entry * (1 - p.stop_loss_pct / 100);
    let stop = firstStop;
    const target = entry * (1 + p.take_profit_pct / 100);
    let high = entry;
    let j = i + 1;
    let exit: number | null = null;
    let reason: SimTrade["reason"] = "end";
    for (; j < bars.length; j++) {
      const b = bars[j]!;
      if (b.l <= stop) { exit = Math.min(stop, b.o); reason = stop > firstStop + 1e-9 ? "trailing" : "stop"; break; }
      if (b.h >= target) { exit = Math.max(target, b.o); reason = "target"; break; }
      high = Math.max(high, b.h);
      if (p.trailing_stop_pct !== null) stop = Math.max(stop, high * (1 - p.trailing_stop_pct / 100));
      if (j - i >= maxBars) {
        const net = ((b.c - entry) / entry) * 100 - 2 * feeRate * 100 - p.slippage_bps / 100;
        if (p.force_exit_at_max_hold || net >= p.min_profit_pct) { exit = b.c; reason = "max_hold"; break; }
      }
    }
    if (exit === null) { exit = bars[bars.length - 1]!.c; j = bars.length - 1; }
    const pnl = qty * (exit - entry) - feeRate * qty * (entry + exit);
    out.push({ pair, side: "long", openedAt: bars[i]!.t, closedAt: bars[Math.min(j, bars.length - 1)]!.t, entry, exit, pnlUsd: Math.round(pnl * 100) / 100, reason });
    i = j + 1;
  }
  return out;
}

/**
 * A simplified Perfect Pullback replay on candles (labelled as such): uptrend
 * (fast EMA above slow), a bar whose low tags the fast EMA and closes back
 * above it, stop under the lowest low of the last 5 bars less the buffer,
 * target at min reward:risk. The live card's resistance and volume checks
 * need data a candle replay does not have, so they are not applied.
 */
export function simulatePullback(pair: string, bars: readonly Bar[], p: PullbackParams, feeRate: number, stakeUsd = 6): SimTrade[] {
  const closes = bars.map((b) => b.c);
  const fast = emaSeries(closes, p.ema_fast);
  const slow = emaSeries(closes, p.ema_slow);
  const tf = Math.max(1, p.timeframe_minutes ?? 60);
  const maxBars = Math.max(1, Math.round((p.max_hold_hours * 60) / Math.max(tf, 60)));
  const out: SimTrade[] = [];
  let i = Math.max(p.ema_slow + 5, 10);
  while (i < bars.length - 1) {
    const b = bars[i]!;
    const f = fast[i], s = slow[i];
    if (f === undefined || s === undefined || f === null || s === null || !(f > s) || !(b.l <= f && b.c > f)) { i += 1; continue; }
    let swing = Infinity;
    for (let k = i - 4; k <= i; k++) swing = Math.min(swing, bars[k]!.l);
    const entry = b.c;
    const stop = swing * (1 - p.stop_buffer_pct / 100);
    const risk = entry - stop;
    if (!(risk > 0)) { i += 1; continue; }
    const target = entry + p.min_reward_risk * risk;
    const qty = stakeUsd / entry;
    let j = i + 1;
    let exit: number | null = null;
    let reason: SimTrade["reason"] = "end";
    for (; j < bars.length; j++) {
      const c = bars[j]!;
      if (c.l <= stop) { exit = Math.min(stop, c.o); reason = "stop"; break; }
      if (c.h >= target) { exit = Math.max(target, c.o); reason = "target"; break; }
      if (j - i >= maxBars) {
        const net = ((c.c - entry) / entry) * 100 - 2 * feeRate * 100;
        if (p.force_exit_at_max_hold || net >= p.min_profit_pct) { exit = c.c; reason = "max_hold"; break; }
      }
    }
    if (exit === null) { exit = bars[bars.length - 1]!.c; j = bars.length - 1; }
    const pnl = qty * (exit - entry) - feeRate * qty * (entry + exit);
    out.push({ pair, side: "long", openedAt: b.t, closedAt: bars[Math.min(j, bars.length - 1)]!.t, entry, exit, pnlUsd: Math.round(pnl * 100) / 100, reason });
    i = j + 1;
  }
  return out;
}
