import {
  DEFAULT_EXIT_CANDLE_MINUTES,
  DEFAULT_MEAN_LOOKBACK_HOURS,
  DEFAULT_RSI_BUY_BELOW,
  DEFAULT_RSI_SELL_ABOVE,
  DEFAULT_SPOT_INTERVAL_MINUTES,
  RSI_PERIOD,
  maxSpreadBpsOf,
  slippageBps,
  spotEdgeFloorPoints,
  spotEntryOf,
  type StrategyRule,
} from "./strategy";
import { bucketCapUsd, symbolCapUsd } from "./desk-run";
import { PULLBACK_DEFAULTS, type PullbackParams } from "./pullback";
import { SHORT_DEFAULTS, type ShortParams } from "./short";
import { RESISTANCE_SOURCES } from "./indicators";
import { KRAKEN_STARTER_TAKER_RATE } from "./fees";
import { DEFAULT_MIN_PROFIT_PCT } from "./exits";

/**
 * Every setting each strategy kind's evaluator reads, in one list per kind:
 * which group it belongs to (Entry or Exit), its unit, its range and today's
 * default. The strategy pages render these lists and the server validates
 * against the strategy's own schema, so a field shown here is a field the
 * evaluator actually uses. Pure: no I/O.
 */

export type ParamValue = number | string | boolean | null | readonly string[];

export interface ParamSpec {
  readonly key: string;
  readonly label: string;
  readonly group: "entry" | "exit";
  /** Entry settings are split into the signal and the size and caps. */
  readonly section: "signal" | "caps" | "exit";
  /** What the evaluator does with it, in one line. */
  readonly use: string;
  readonly unit: string;
  readonly kind: "number" | "select" | "toggle" | "multi";
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly integer?: boolean;
  readonly options?: readonly { readonly value: string | number; readonly label: string }[];
  /** A number field that may be left blank; the text says what blank means. */
  readonly blank?: string;
  /** For "0 = off" style fields: the stored value that switches it off. */
  readonly off?: { readonly value: number; readonly label: string };
  /** Today's default, shown next to the field. */
  readonly defaultValue: ParamValue;
}

/* -------------------------------------------------------------- Re-entry */

export const REENTRY_PARAMS: readonly ParamSpec[] = [
  { key: "spot_entry", label: "Entry side", group: "entry", section: "signal", use: "Which side of the mean a buy may enter on: a dip below it, a breakout above it, or either.", unit: "", kind: "select", options: [{ value: "dip", label: "Dips" }, { value: "breakout", label: "Breakouts" }, { value: "both", label: "Both" }], defaultValue: "both" },
  { key: "candle_interval_minutes", label: "Candle interval", group: "entry", section: "signal", use: "Candles the mean and RSI are read from.", unit: "min", kind: "select", options: [{ value: 15, label: "15 min" }, { value: 60, label: "1 hour" }, { value: 240, label: "4 hours" }], defaultValue: DEFAULT_SPOT_INTERVAL_MINUTES },
  { key: "mean_lookback_hours", label: "Mean lookback", group: "entry", section: "signal", use: "How far back the average price looks. Must cover 5 to 700 candles.", unit: "h", kind: "number", min: 1, max: 2880, step: 1, defaultValue: DEFAULT_MEAN_LOOKBACK_HOURS },
  { key: "spot_edge_floor_points", label: "Entry distance from the mean", group: "entry", section: "signal", use: "A buy needs the price at least this far from the mean (on the entry side).", unit: "%", kind: "number", min: 0, max: 25, step: 0.01, defaultValue: 1.5 },
  { key: "rsi_period", label: "RSI period", group: "entry", section: "signal", use: "Candles in the RSI average (Wilder).", unit: "candles", kind: "number", min: 2, max: 50, step: 1, integer: true, defaultValue: RSI_PERIOD },
  { key: "rsi_buy_below", label: "RSI buy at or below", group: "entry", section: "signal", use: "RSI at or below this is oversold: a way into a buy (dips only).", unit: "RSI", kind: "number", min: 0, max: 100, step: 1, off: { value: 0, label: "0 = off" }, defaultValue: DEFAULT_RSI_BUY_BELOW },
  { key: "entry_logic", label: "Entry logic", group: "entry", section: "signal", use: "Or: the mean distance OR RSI oversold opens a buy. And: both are needed.", unit: "", kind: "select", options: [{ value: "or", label: "Distance OR RSI" }, { value: "and", label: "Distance AND RSI" }], defaultValue: "or" },
  { key: "max_stake_usd", label: "Per Trade Amount in USD", group: "entry", section: "caps", use: "The most one buy costs.", unit: "$", kind: "number", min: 0.01, max: 10_000, step: 0.01, defaultValue: 6 },
  { key: "max_shares", label: "Max size per order", group: "entry", section: "caps", use: "The most units of the coin one order may buy.", unit: "units", kind: "number", min: 1, max: 1_000_000_000, step: 1, integer: true, defaultValue: 200 },
  { key: "max_open_positions", label: "Max open positions", group: "entry", section: "caps", use: "Optional extra limit. The account risk budget already decides how many positions fit.", unit: "", kind: "number", min: 1, max: 50, step: 1, integer: true, blank: "blank = no fixed limit (the risk budget decides)", defaultValue: null },
  { key: "min_account_balance_usd", label: "Minimum account balance", group: "entry", section: "caps", use: "A new buy is allowed only if equity minus the worst-case loss of every open position and this one stays at or above this.", unit: "$", kind: "number", min: 0, max: 10_000_000, step: 0.01, blank: "blank = $10 or 30% of equity, whichever is higher", defaultValue: null },
  { key: "daily_cap_usd", label: "Daily cap", group: "entry", section: "caps", use: "The most bought in one UTC day. Live, it is never more than today's spend plus the free cash.", unit: "$", kind: "number", min: 0.01, max: 100_000, step: 0.01, defaultValue: 150 },
  { key: "max_symbol_exposure_usd", label: "Per-coin cap", group: "entry", section: "caps", use: "The most held in one coin across positions.", unit: "$", kind: "number", min: 0.01, max: 100_000, step: 0.01, blank: "blank = one trade's stake (one position per coin)", defaultValue: null },
  { key: "max_bucket_exposure_usd", label: "Per-pair cap", group: "entry", section: "caps", use: "The most held in one trading pair at one venue.", unit: "$", kind: "number", min: 0.01, max: 100_000, step: 0.01, blank: "blank = half the daily cap", defaultValue: null },
  { key: "max_spread_bps", label: "Max spread", group: "entry", section: "caps", use: "No buy when the bid-ask spread is wider than this.", unit: "bp", kind: "number", min: 0, max: 2000, step: 1, blank: "blank = the slippage tolerance", defaultValue: null },
  { key: "slippage_bps", label: "Slippage tolerance", group: "entry", section: "caps", use: "At decision time the live price may move this far from the proposal; also counted in the take-profit fee check.", unit: "bp", kind: "number", min: 0, max: 2000, step: 1, defaultValue: 50 },
  { key: "min_volume24h_usd", label: "24h volume floor", group: "entry", section: "caps", use: "No buy when the venue's 24h volume is below this.", unit: "$", kind: "number", min: 0, max: 1_000_000_000_000, step: 1, off: { value: 0, label: "0 = no floor" }, defaultValue: 0 },
  { key: "min_liquidity_usd", label: "Book depth floor", group: "entry", section: "caps", use: "No buy when the top 25 book levels hold less than this.", unit: "$", kind: "number", min: 0, max: 1_000_000_000_000, step: 1, off: { value: 0, label: "0 = no floor" }, defaultValue: 0 },
  { key: "stop_loss_pct", label: "Stop-loss", group: "exit", section: "exit", use: "Percent of the trade amount you accept losing: sell everything when the trade is down this much from the fill. A native stop goes on at the venue too. Required, together with the trailing stop.", unit: "% of trade", kind: "number", min: 0.01, max: 50, step: 0.01, defaultValue: 3.5 },
  { key: "take_profit_pct", label: "Take-profit", group: "exit", section: "exit", use: `Sell everything this far above the fill price. Must clear ${(KRAKEN_STARTER_TAKER_RATE * 200).toFixed(1)}% fees plus slippage.`, unit: "%", kind: "number", min: 0, max: 500, step: 0.01, off: { value: 0, label: "0 = none (let winners run)" }, defaultValue: null },
  { key: "trailing_stop_pct", label: "Trailing stop", group: "exit", section: "exit", use: "Percent of the trade amount, measured from the trade's highest value since the fill; it never moves down. Required, together with the stop-loss. On Kraken it is placed as Kraken's own trailing-stop order when it is at least as tight as the stop-loss.", unit: "% of trade", kind: "number", min: 0.01, max: 50, step: 0.01, defaultValue: 3.5 },
  { key: "max_hold_hours", label: "Max hold", group: "exit", section: "exit", use: "Sell at market after this long.", unit: "h", kind: "number", min: 0, max: 8760, step: 0.25, off: { value: 0, label: "0 = off" }, defaultValue: null },
  { key: "rsi_sell_above", label: "RSI sell at or above", group: "exit", section: "exit", use: "RSI at or above this sells a position, only when it is in profit after fees.", unit: "RSI", kind: "number", min: 0, max: 100, step: 1, off: { value: 100, label: "100 = off" }, defaultValue: DEFAULT_RSI_SELL_ABOVE },
  { key: "exit_candle_minutes", label: "Exit candles", group: "exit", section: "exit", use: "Candles the per-minute exit check reads for the stop, target and trail.", unit: "min", kind: "select", options: [{ value: 1, label: "1 min" }, { value: 5, label: "5 min" }, { value: 15, label: "15 min" }], defaultValue: DEFAULT_EXIT_CANDLE_MINUTES },
  { key: "min_profit_pct", label: "Minimum profit to exit", group: "exit", section: "exit", use: "An RSI sell or a max-hold sale happens only if it nets at least this after both fees and slippage. The stop-loss and take-profit ignore it.", unit: "%", kind: "number", min: 0, max: 20, step: 0.01, defaultValue: DEFAULT_MIN_PROFIT_PCT },
  { key: "force_exit_at_max_hold", label: "Force exit at max hold even at a loss", group: "exit", section: "exit", use: "Off: at max hold it sells only in profit, otherwise keeps holding until the take-profit or a stop. On: sells at max hold whatever the price.", unit: "", kind: "toggle", defaultValue: false },
  { key: "entry_order_type", label: "Entry order type", group: "entry", section: "caps", use: "Market: a marketable limit, as before. Limit (maker, post-only): rests at the bid and is never allowed to take liquidity; Kraken spot only.", unit: "", kind: "select", options: [{ value: "market", label: "Market" }, { value: "limit_post_only", label: "Limit (maker, post-only)" }], defaultValue: "market" },
  { key: "cancel_after_bars", label: "Cancel unfilled limit after", group: "entry", section: "caps", use: "Limit entries only: an unfilled limit is cancelled after this many candles of the candle interval and logged as missed; a partial fill keeps what filled.", unit: "candles", kind: "number", min: 1, max: 50, step: 1, integer: true, defaultValue: 3 },
  { key: "trail_mode", label: "Trailing stop by", group: "exit", section: "exit", use: "Percent: the trailing stop % above. ATR: a multiple of ATR(14) on the candle interval, turned into a % of the close at the moment the trailing stop is placed (Kraken trails by a fixed offset).", unit: "", kind: "select", options: [{ value: "pct", label: "Percent" }, { value: "atr", label: "× ATR(14)" }], defaultValue: "pct" },
  { key: "trail_atr_mult", label: "Trailing ATR multiple", group: "exit", section: "exit", use: "Used when the trailing stop is by ATR: the stop trails the high by this many ATR(14).", unit: "× ATR", kind: "number", min: 0.5, max: 10, step: 0.1, defaultValue: 3 },
  { key: "trail_start_after_r", label: "Start trailing after +1R", group: "exit", section: "exit", use: "Founder-approved exception to the both-stops rule: until the trade is up 1R (one stop-loss distance), only the stationary stop-loss protects it, in place from entry. At +1R the native Kraken trailing stop is placed and recorded; if that fails you are alerted and the stop-loss is kept. Off: the trailing stop is in place from entry.", unit: "", kind: "toggle", defaultValue: false },
  { key: "entry_score_min", label: "Minimum entry score", group: "entry", section: "signal", use: "The base signal must also score at least this on the walk-forward entry model (0 to 1). Enforced only while that model passes the profitability gate out of sample; until then the score is logged on every decision and never blocks.", unit: "", kind: "number", min: 0, max: 1, step: 0.01, blank: "blank = no threshold", defaultValue: null },
];

/** Prediction-market fields: shown on spot pages as "n/a on spot" with their value, never edited there. */
export const PREDICTION_ONLY_FIELDS = ["edge_floor_points", "slippage_points", "direction", "outcome", "min_days", "max_days"] as const;

/** Values for the editor: what each field reads as today (blank only where blank has a meaning). */
export function reentryValues(rule: StrategyRule): Record<string, ParamValue> {
  return {
    spot_entry: spotEntryOf(rule),
    candle_interval_minutes: rule.candle_interval_minutes ?? DEFAULT_SPOT_INTERVAL_MINUTES,
    mean_lookback_hours: rule.mean_lookback_hours ?? DEFAULT_MEAN_LOOKBACK_HOURS,
    spot_edge_floor_points: spotEdgeFloorPoints(rule),
    rsi_period: rule.rsi_period ?? RSI_PERIOD,
    rsi_buy_below: rule.rsi_buy_below ?? DEFAULT_RSI_BUY_BELOW,
    entry_logic: rule.entry_logic ?? "or",
    max_stake_usd: rule.max_stake_usd,
    max_shares: rule.max_shares,
    max_open_positions: rule.max_open_positions,
    min_account_balance_usd: rule.min_account_balance_usd ?? null,
    daily_cap_usd: rule.daily_cap_usd,
    max_symbol_exposure_usd: rule.max_symbol_exposure_usd,
    max_bucket_exposure_usd: rule.max_bucket_exposure_usd,
    max_spread_bps: rule.max_spread_bps ?? null,
    slippage_bps: slippageBps(rule),
    min_volume24h_usd: rule.min_volume24h_usd,
    min_liquidity_usd: rule.min_liquidity_usd,
    stop_loss_pct: rule.stop_loss_pct ?? 3.5,
    take_profit_pct: rule.take_profit_pct ?? 0,
    trailing_stop_pct: rule.trailing_stop_pct ?? 3.5,
    max_hold_hours: rule.max_hold_hours ?? 0,
    rsi_sell_above: rule.rsi_sell_above ?? DEFAULT_RSI_SELL_ABOVE,
    exit_candle_minutes: rule.exit_candle_minutes ?? DEFAULT_EXIT_CANDLE_MINUTES,
    min_profit_pct: rule.min_profit_pct ?? DEFAULT_MIN_PROFIT_PCT,
    force_exit_at_max_hold: rule.force_exit_at_max_hold ?? false,
    entry_order_type: rule.entry_order_type ?? "market",
    cancel_after_bars: rule.cancel_after_bars ?? 3,
    entry_score_min: rule.entry_score_min ?? null,
    trail_mode: rule.trail_mode ?? "pct",
    trail_atr_mult: rule.trail_atr_mult ?? 3,
    trail_start_after_r: rule.trail_start_after_r ?? false,
  };
}

/** Effective values worth spelling out next to a field ("effective $6"). */
export function reentryEffective(rule: StrategyRule): Record<string, string> {
  return {
    max_symbol_exposure_usd: `effective $${symbolCapUsd(rule)}`,
    max_bucket_exposure_usd: `effective $${bucketCapUsd(rule)}`,
    max_spread_bps: `effective ${maxSpreadBpsOf(rule)}bp`,
  };
}

/**
 * Turn editor values into rule columns. "0 = off" exits become null; blank
 * optional caps become null. Only keys in REENTRY_PARAMS are read: nothing
 * else on the rule can be changed through this path.
 */
export function reentryPatch(values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const spec of REENTRY_PARAMS) {
    if (!(spec.key in values)) continue;
    const v = values[spec.key];
    if (spec.kind === "number") {
      if (v === null || v === "" || v === undefined) {
        if (spec.blank) out[spec.key] = null;
        else out[spec.key] = Number.NaN;
        continue;
      }
      const n = typeof v === "number" ? v : Number(v);
      if (spec.off && spec.off.value === 0 && n === 0 && ["stop_loss_pct", "take_profit_pct", "trailing_stop_pct", "max_hold_hours"].includes(spec.key)) out[spec.key] = null;
      else out[spec.key] = n;
    } else if (spec.key === "candle_interval_minutes" || spec.key === "exit_candle_minutes") {
      out[spec.key] = Number(v);
    } else out[spec.key] = v;
  }
  return out;
}

/* -------------------------------------------------------------- Pullback */

const RESISTANCE_LABEL: Record<(typeof RESISTANCE_SOURCES)[number], string> = {
  swing_high: "Prior swing highs",
  high_of_day: "High of day",
  prior_session_high: "Prior session high",
  daily_ma: "Daily moving average",
  round_number: "Round numbers",
};

export const PULLBACK_PARAMS: readonly ParamSpec[] = [
  { key: "timeframe_minutes", label: "Timeframe", group: "entry", section: "signal", use: "Candles the whole checklist is read on.", unit: "min", kind: "select", options: [{ value: 1, label: "1 min" }, { value: 5, label: "5 min" }, { value: 15, label: "15 min" }], defaultValue: PULLBACK_DEFAULTS.timeframe_minutes },
  { key: "min_candles", label: "Candles needed", group: "entry", section: "signal", use: "The checklist is not read with fewer closed candles than this.", unit: "candles", kind: "number", min: 10, max: 300, step: 1, integer: true, defaultValue: PULLBACK_DEFAULTS.min_candles },
  { key: "ema_fast", label: "Fast EMA", group: "entry", section: "signal", use: "Uptrend needs fast EMA over slow EMA; the trigger wicks under the fast EMA.", unit: "candles", kind: "number", min: 2, max: 50, step: 1, integer: true, defaultValue: PULLBACK_DEFAULTS.ema_fast },
  { key: "ema_slow", label: "Slow EMA", group: "entry", section: "signal", use: "The slower EMA the fast one must be above.", unit: "candles", kind: "number", min: 3, max: 200, step: 1, integer: true, defaultValue: PULLBACK_DEFAULTS.ema_slow },
  { key: "vwap_session", label: "VWAP session", group: "entry", section: "signal", use: "Uptrend needs the trigger close above VWAP over this session.", unit: "", kind: "select", options: [{ value: "utc_day", label: "UTC day" }, { value: "rolling_24h", label: "Rolling 24h" }], defaultValue: PULLBACK_DEFAULTS.vwap_session },
  { key: "swing_span", label: "Swing lookback", group: "entry", section: "signal", use: "Candles either side that make a swing high or low (higher highs and lows, swing resistance).", unit: "candles", kind: "number", min: 1, max: 10, step: 1, integer: true, defaultValue: PULLBACK_DEFAULTS.swing_span },
  { key: "resistance_sources", label: "Resistance sources", group: "entry", section: "signal", use: "Levels that count as the next resistance (the target).", unit: "", kind: "multi", options: RESISTANCE_SOURCES.map((s) => ({ value: s, label: RESISTANCE_LABEL[s] })), defaultValue: PULLBACK_DEFAULTS.resistance_sources },
  { key: "daily_ma_period", label: "Daily MA period", group: "entry", section: "signal", use: "Length of the daily moving average used as resistance.", unit: "days", kind: "number", min: 5, max: 200, step: 1, integer: true, defaultValue: PULLBACK_DEFAULTS.daily_ma_period },
  { key: "min_reward_risk", label: "Minimum reward:risk", group: "entry", section: "signal", use: "Reward to the next resistance over risk to the stop, fees included, must reach this.", unit: "x", kind: "number", min: 0.5, max: 20, step: 0.1, defaultValue: PULLBACK_DEFAULTS.min_reward_risk },
  { key: "volume_lookback", label: "Volume window", group: "entry", section: "signal", use: "Candles in the pullback, compared with the same number before it.", unit: "candles", kind: "number", min: 1, max: 20, step: 1, integer: true, defaultValue: PULLBACK_DEFAULTS.volume_lookback },
  { key: "volume_dry_up_ratio", label: "Volume dry-up", group: "entry", section: "signal", use: "Pullback volume must average below this multiple of the window before it.", unit: "x", kind: "number", min: 0.1, max: 2, step: 0.05, defaultValue: PULLBACK_DEFAULTS.volume_dry_up_ratio },
  { key: "volume_return_ratio", label: "Volume return", group: "entry", section: "signal", use: "The trigger candle's volume must be above this multiple of the pullback average.", unit: "x", kind: "number", min: 0.5, max: 10, step: 0.05, defaultValue: PULLBACK_DEFAULTS.volume_return_ratio },
  { key: "risk_per_trade_usd", label: "Risk per trade", group: "entry", section: "caps", use: "Size = min(stake / entry, risk / (entry - stop)).", unit: "$", kind: "number", min: 0.01, max: 100_000, step: 0.01, defaultValue: PULLBACK_DEFAULTS.risk_per_trade_usd },
  { key: "stop_buffer_pct", label: "Stop buffer", group: "exit", section: "exit", use: "The stop sits this far under the trigger candle's low.", unit: "%", kind: "number", min: 0, max: 5, step: 0.01, defaultValue: PULLBACK_DEFAULTS.stop_buffer_pct },
  { key: "trim_pct", label: "Trim per breakout", group: "exit", section: "exit", use: "Share of what is left sold on each breakout; the stop moves up to that candle's low.", unit: "%", kind: "number", min: 0, max: 100, step: 1, defaultValue: PULLBACK_DEFAULTS.trim_pct },
  { key: "topping_tail_wick_ratio", label: "Topping-tail wick", group: "exit", section: "exit", use: "Sell all on an upper wick at least this many times the body, on above-average volume.", unit: "x", kind: "number", min: 0.5, max: 20, step: 0.1, defaultValue: PULLBACK_DEFAULTS.topping_tail_wick_ratio },
  { key: "avg_volume_period", label: "Average volume period", group: "exit", section: "exit", use: "Candles averaged for \"above-average volume\" on a topping tail.", unit: "candles", kind: "number", min: 5, max: 100, step: 1, integer: true, defaultValue: PULLBACK_DEFAULTS.avg_volume_period },
  { key: "exit_at_target", label: "Sell at the target", group: "exit", section: "exit", use: "Sell everything when the planned resistance is reached.", unit: "", kind: "toggle", defaultValue: PULLBACK_DEFAULTS.exit_at_target },
  { key: "max_hold_hours", label: "Max hold", group: "exit", section: "exit", use: "After this long, sell if it nets the minimum profit (or always, with force exit on).", unit: "h", kind: "number", min: 0.25, max: 336, step: 0.25, defaultValue: PULLBACK_DEFAULTS.max_hold_hours },
  { key: "min_profit_pct", label: "Minimum profit to exit", group: "exit", section: "exit", use: "A topping-tail sale, a trim or a max-hold sale happens only if it nets at least this after both fees. The stop and the target ignore it.", unit: "%", kind: "number", min: 0, max: 20, step: 0.01, defaultValue: PULLBACK_DEFAULTS.min_profit_pct },
  { key: "force_exit_at_max_hold", label: "Force exit at max hold even at a loss", group: "exit", section: "exit", use: "Off: at max hold it sells only in profit. On: sells whatever the price.", unit: "", kind: "toggle", defaultValue: PULLBACK_DEFAULTS.force_exit_at_max_hold },
  { key: "assets", label: "Markets", group: "entry", section: "signal", use: "Coins the checklist is read on, vs the quote below on Kraken.", unit: "", kind: "multi", options: [{ value: "BTC", label: "BTC" }, { value: "ETH", label: "ETH" }, { value: "SOL", label: "SOL" }], defaultValue: [...PULLBACK_DEFAULTS.assets] },
  { key: "quote", label: "Quote", group: "entry", section: "signal", use: "USDC pairs, or USD pairs.", unit: "", kind: "select", options: [{ value: "USDC", label: "USDC" }, { value: "USD", label: "USD" }], defaultValue: PULLBACK_DEFAULTS.quote },
  { key: "entry_order_type", label: "Entry order type", group: "entry", section: "caps", use: "Market: a marketable limit, as before. Limit (maker, post-only): rests at the trigger close and is never allowed to take liquidity.", unit: "", kind: "select", options: [{ value: "market", label: "Market" }, { value: "limit_post_only", label: "Limit (maker, post-only)" }], defaultValue: PULLBACK_DEFAULTS.entry_order_type },
  { key: "cancel_after_bars", label: "Cancel unfilled limit after", group: "entry", section: "caps", use: "Limit entries only: an unfilled limit is cancelled after this many candles and logged as missed; a partial fill keeps what filled.", unit: "candles", kind: "number", min: 1, max: 50, step: 1, integer: true, defaultValue: PULLBACK_DEFAULTS.cancel_after_bars },
];

/** Caps on a Pullback strategy: stored as its rules, checked by the shared spot rule checker. */
export const PULLBACK_CAP_PARAMS: readonly ParamSpec[] = [
  { key: "max_stake_usd", label: "Per Trade Amount in USD", group: "entry", section: "caps", use: "The most one buy costs.", unit: "$", kind: "number", min: 0.01, max: 10_000, step: 0.01, defaultValue: 50 },
  { key: "max_open_positions", label: "Max open positions", group: "entry", section: "caps", use: "Optional extra limit. The account risk budget already decides how many positions fit.", unit: "", kind: "number", min: 1, max: 20, step: 1, integer: true, blank: "blank = no fixed limit (the risk budget decides)", defaultValue: null },
  { key: "min_account_balance_usd", label: "Minimum account balance", group: "entry", section: "caps", use: "A new buy is allowed only if equity minus every open worst case and this one stays at or above this.", unit: "$", kind: "number", min: 0, max: 10_000_000, step: 0.01, blank: "blank = $10 or 30% of equity, whichever is higher", defaultValue: null },
  { key: "daily_cap_usd", label: "Daily cap", group: "entry", section: "caps", use: "The most bought in one UTC day. Live, never more than today's spend plus the free cash.", unit: "$", kind: "number", min: 0.01, max: 100_000, step: 0.01, defaultValue: 150 },
  { key: "max_symbol_exposure_usd", label: "Per-coin cap", group: "entry", section: "caps", use: "The most held in one coin.", unit: "$", kind: "number", min: 0.01, max: 100_000, step: 0.01, blank: "blank = one trade's stake (one position per coin)", defaultValue: null },
  { key: "max_bucket_exposure_usd", label: "Per-pair cap", group: "entry", section: "caps", use: "The most held in one pair.", unit: "$", kind: "number", min: 0.01, max: 100_000, step: 0.01, blank: "blank = half the daily cap", defaultValue: null },
  { key: "slippage_bps", label: "Slippage / max spread", group: "entry", section: "caps", use: "Widest spread accepted, and how far the entry may be chased.", unit: "bp", kind: "number", min: 0, max: 500, step: 1, defaultValue: 30 },
  { key: "min_volume24h_usd", label: "24h volume floor", group: "entry", section: "caps", use: "No buy below this 24h volume.", unit: "$", kind: "number", min: 0, max: 1_000_000_000_000, step: 1, off: { value: 0, label: "0 = no floor" }, defaultValue: 0 },
  { key: "min_liquidity_usd", label: "Book depth floor", group: "entry", section: "caps", use: "No buy below this displayed depth.", unit: "$", kind: "number", min: 0, max: 1_000_000_000_000, step: 1, off: { value: 0, label: "0 = no floor" }, defaultValue: 0 },
];

export function pullbackValues(p: PullbackParams, rule: StrategyRule | undefined): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const s of PULLBACK_PARAMS) out[s.key] = (p as unknown as Record<string, ParamValue>)[s.key] ?? s.defaultValue;
  if (rule) {
    out["max_stake_usd"] = rule.max_stake_usd;
    out["max_open_positions"] = rule.max_open_positions;
    out["min_account_balance_usd"] = rule.min_account_balance_usd ?? null;
    out["daily_cap_usd"] = rule.daily_cap_usd;
    out["max_symbol_exposure_usd"] = rule.max_symbol_exposure_usd;
    out["max_bucket_exposure_usd"] = rule.max_bucket_exposure_usd;
    out["slippage_bps"] = slippageBps(rule);
    out["min_volume24h_usd"] = rule.min_volume24h_usd;
    out["min_liquidity_usd"] = rule.min_liquidity_usd;
  } else for (const s of PULLBACK_CAP_PARAMS) out[s.key] = s.defaultValue;
  return out;
}

/** Split editor values into the pullback params and the caps the server validates. */
export function pullbackPatch(values: Record<string, unknown>, base: PullbackParams): { params: Record<string, unknown>; caps: Record<string, unknown> } {
  const num = (v: unknown, blank: boolean) => (v === null || v === "" || v === undefined ? (blank ? null : Number.NaN) : Number(v));
  const params: Record<string, unknown> = { assets: base.assets, quote: base.quote };
  for (const s of PULLBACK_PARAMS) {
    const v = values[s.key];
    params[s.key] = s.kind === "number" ? num(v, false) : s.kind === "toggle" ? v === true || v === "true" : s.key === "timeframe_minutes" ? Number(v) : v === undefined ? params[s.key] : v;
  }
  const caps: Record<string, unknown> = {};
  for (const s of PULLBACK_CAP_PARAMS) caps[s.key] = num(values[s.key], !!s.blank);
  return { params, caps };
}

/* ----------------------------------------------------------------- Short */

export const SHORT_PARAMS: readonly ParamSpec[] = [
  { key: "candle_interval_minutes", label: "Candle interval", group: "entry", section: "signal", use: "Candles the mean and RSI are read from.", unit: "min", kind: "select", options: [{ value: 15, label: "15 min" }, { value: 60, label: "1 hour" }, { value: 240, label: "4 hours" }], defaultValue: SHORT_DEFAULTS.candle_interval_minutes },
  { key: "mean_lookback_hours", label: "Mean lookback", group: "entry", section: "signal", use: "How far back the average price looks. Must cover 5 to 700 candles.", unit: "h", kind: "number", min: 1, max: 2880, step: 1, defaultValue: SHORT_DEFAULTS.mean_lookback_hours },
  { key: "entry_pct", label: "Entry: above the mean by", group: "entry", section: "signal", use: "A short needs the bid at least this far above the mean.", unit: "%", kind: "number", min: 0.1, max: 25, step: 0.01, defaultValue: SHORT_DEFAULTS.entry_pct },
  { key: "rsi_period", label: "RSI period", group: "entry", section: "signal", use: "Candles in the RSI average (Wilder).", unit: "candles", kind: "number", min: 2, max: 50, step: 1, integer: true, defaultValue: SHORT_DEFAULTS.rsi_period },
  { key: "rsi_enter_above", label: "RSI short at or above", group: "entry", section: "signal", use: "RSI at or above this is overbought: a way into a short.", unit: "RSI", kind: "number", min: 50, max: 100, step: 1, off: { value: 100, label: "100 = off" }, defaultValue: SHORT_DEFAULTS.rsi_enter_above },
  { key: "entry_logic", label: "Entry logic", group: "entry", section: "signal", use: "Or: distance OR RSI opens a short. And: both are needed.", unit: "", kind: "select", options: [{ value: "or", label: "Distance OR RSI" }, { value: "and", label: "Distance AND RSI" }], defaultValue: SHORT_DEFAULTS.entry_logic },
  { key: "stake_usd", label: "Per Short Amount in USD (paper)", group: "entry", section: "caps", use: "Paper notional of one short.", unit: "$", kind: "number", min: 0.01, max: 10_000, step: 0.01, defaultValue: SHORT_DEFAULTS.stake_usd },
  { key: "max_open_positions", label: "Max open shorts", group: "entry", section: "caps", use: "No new short while this many are open.", unit: "", kind: "number", min: 1, max: 20, step: 1, integer: true, defaultValue: SHORT_DEFAULTS.max_open_positions },
  { key: "daily_cap_usd", label: "Daily cap (paper)", group: "entry", section: "caps", use: "The most shorted in one UTC day.", unit: "$", kind: "number", min: 0.01, max: 100_000, step: 0.01, defaultValue: SHORT_DEFAULTS.daily_cap_usd },
  { key: "slippage_bps", label: "Max spread", group: "entry", section: "caps", use: "No short when the spread is wider than this.", unit: "bp", kind: "number", min: 0, max: 500, step: 1, defaultValue: SHORT_DEFAULTS.slippage_bps },
  { key: "stop_loss_pct", label: "Stop-loss, above entry", group: "exit", section: "exit", use: "Buy back everything this far above the entry.", unit: "%", kind: "number", min: 0.01, max: 50, step: 0.01, defaultValue: SHORT_DEFAULTS.stop_loss_pct },
  { key: "take_profit_pct", label: "Take-profit, below entry", group: "exit", section: "exit", use: "Buy back everything this far below the entry.", unit: "%", kind: "number", min: 0.01, max: 90, step: 0.01, defaultValue: SHORT_DEFAULTS.take_profit_pct },
  { key: "trailing_stop_pct", label: "Trailing stop", group: "exit", section: "exit", use: "The stop follows the low this far above it and never moves up.", unit: "%", kind: "number", min: 0, max: 50, step: 0.01, off: { value: 0, label: "0 = off" }, defaultValue: 0 },
  { key: "max_hold_hours", label: "Max hold", group: "exit", section: "exit", use: "Buy back at market after this long.", unit: "h", kind: "number", min: 0, max: 720, step: 0.25, off: { value: 0, label: "0 = off" }, defaultValue: 0 },
  { key: "exit_candle_minutes", label: "Exit candles", group: "exit", section: "exit", use: "Candles the per-minute exit check reads.", unit: "min", kind: "select", options: [{ value: 1, label: "1 min" }, { value: 5, label: "5 min" }, { value: 15, label: "15 min" }], defaultValue: SHORT_DEFAULTS.exit_candle_minutes },
  { key: "min_profit_pct", label: "Minimum profit to exit", group: "exit", section: "exit", use: "A max-hold cover happens only if it nets at least this after both fees and slippage. The stop and take-profit ignore it.", unit: "%", kind: "number", min: 0, max: 20, step: 0.01, defaultValue: SHORT_DEFAULTS.min_profit_pct },
  { key: "force_exit_at_max_hold", label: "Force cover at max hold even at a loss", group: "exit", section: "exit", use: "Off: at max hold it covers only in profit. On: covers whatever the price.", unit: "", kind: "toggle", defaultValue: SHORT_DEFAULTS.force_exit_at_max_hold },
];

export function shortValues(p: ShortParams): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const s of SHORT_PARAMS) out[s.key] = (p as unknown as Record<string, ParamValue>)[s.key] ?? s.defaultValue;
  out["trailing_stop_pct"] = p.trailing_stop_pct ?? 0;
  out["max_hold_hours"] = p.max_hold_hours ?? 0;
  return out;
}

export function shortPatch(values: Record<string, unknown>, base: ShortParams): Record<string, unknown> {
  const out: Record<string, unknown> = { assets: base.assets, quote: base.quote };
  for (const s of SHORT_PARAMS) {
    const v = values[s.key];
    if (s.kind === "select") out[s.key] = typeof s.defaultValue === "number" ? Number(v) : v;
    else if (s.kind === "toggle") out[s.key] = v === true || v === "true";
    else {
      const n = v === null || v === "" || v === undefined ? Number.NaN : Number(v);
      out[s.key] = (s.key === "trailing_stop_pct" || s.key === "max_hold_hours") && (n === 0 || Number.isNaN(n)) ? null : n;
    }
  }
  return out;
}

/** Fixed facts each kind uses that are not settings, listed so nothing on the page is hidden. */
export const FIXED_NOTES: Record<"reentry" | "pullback" | "short", readonly string[]> = {
  reentry: [
    "A gap of more than 10% from the mean is treated as a bad price read, not a signal (data-fault guard).",
    `Take-profit is checked against Kraken's ${(KRAKEN_STARTER_TAKER_RATE * 100).toFixed(2)}% starter taker fee on each side plus the slippage tolerance.`,
    "An RSI sell, a max-hold sale (unless forced) or a topping-tail sale or trim happens only when it nets the minimum profit after both fees and slippage; the stop-loss and take-profit ignore it.",
  ],
  pullback: [
    "Stop: under the trigger candle's low by the stop buffer; raised to each breakout candle's low; never lowered.",
    "Markets: BTC, ETH and SOL vs USDC on Kraken.",
  ],
  short: [
    "Paper only: no live short path exists.",
    "Profit and loss: entry proceeds minus the cost to buy back, fees on both legs.",
  ],
};

/* ---------------------------------------------------------- Kalshi Perps */

export const PERPS_PARAMS: readonly ParamSpec[] = [
  { key: "candle_interval_minutes", label: "Candle interval", group: "entry", section: "signal", use: "Candles the EMAs, RSI and ATR are read from.", unit: "min", kind: "select", options: [{ value: 60, label: "1 hour" }, { value: 240, label: "4 hours" }, { value: 1440, label: "1 day" }], defaultValue: 60 },
  { key: "ema_fast", label: "EMA fast", group: "entry", section: "signal", use: "Fast EMA crossing above the slow one opens a long; crossing below opens a short.", unit: "candles", kind: "number", min: 2, max: 200, step: 1, integer: true, defaultValue: 9 },
  { key: "ema_slow", label: "EMA slow", group: "entry", section: "signal", use: "The slow EMA of the crossover.", unit: "candles", kind: "number", min: 3, max: 400, step: 1, integer: true, defaultValue: 21 },
  { key: "rsi_period", label: "RSI period", group: "entry", section: "signal", use: "Candles in the RSI average.", unit: "candles", kind: "number", min: 2, max: 50, step: 1, integer: true, defaultValue: 14 },
  { key: "rsi_overbought", label: "RSI overbought", group: "entry", section: "signal", use: "No new long at or above this RSI; no new short at or below 100 minus it.", unit: "", kind: "number", min: 50, max: 100, step: 1, defaultValue: 70 },
  { key: "allow_short", label: "Allow shorts", group: "entry", section: "signal", use: "A downward cross opens a short when on.", unit: "", kind: "toggle", defaultValue: true },
  { key: "leverage", label: "Leverage", group: "entry", section: "caps", use: "Exposure per dollar of margin. The app's hard maximum is 3x.", unit: "x", kind: "number", min: 1, max: 3, step: 0.1, defaultValue: 1 },
  { key: "margin_usd", label: "Margin per position", group: "entry", section: "caps", use: "Isolated margin posted on each entry. Exposure = margin x leverage.", unit: "$", kind: "number", min: 0.01, max: 10_000, step: 0.01, defaultValue: 10 },
  { key: "max_funding_pct", label: "Max expected funding", group: "entry", section: "caps", use: "Skip an entry when expected funding over the planned hold is above this % of exposure.", unit: "%", kind: "number", min: 0, max: 10, step: 0.01, defaultValue: 0.1 },
  { key: "maintenance_margin_rate", label: "Maintenance margin", group: "entry", section: "caps", use: "Used for the liquidation estimate. Entries with liquidation within 2x the stop distance are refused.", unit: "of exposure", kind: "number", min: 0, max: 0.5, step: 0.005, defaultValue: 0.05 },
  { key: "fee_rate", label: "Fee per side", group: "entry", section: "caps", use: "Charged on entry and exit in the risk budget and backtest.", unit: "fraction", kind: "number", min: 0, max: 0.02, step: 0.0001, defaultValue: 0.001 },
  { key: "assumed_funding_pct_8h", label: "Assumed funding (backtest)", group: "entry", section: "caps", use: "Used only when Kalshi's funding estimate cannot be read, and in backtests.", unit: "% / 8h", kind: "number", min: -1, max: 1, step: 0.001, defaultValue: 0.01 },
  { key: "atr_period", label: "ATR period", group: "exit", section: "exit", use: "Candles in the Average True Range.", unit: "candles", kind: "number", min: 2, max: 100, step: 1, integer: true, defaultValue: 14 },
  { key: "atr_stop_mult", label: "Stop (ATR multiple)", group: "exit", section: "exit", use: "Stop distance = ATR x this, placed at Kalshi on every entry.", unit: "x ATR", kind: "number", min: 0.1, max: 20, step: 0.1, defaultValue: 2 },
  { key: "atr_target_mult", label: "Target (ATR multiple)", group: "exit", section: "exit", use: "Take-profit distance = ATR x this. 0 = no target.", unit: "x ATR", kind: "number", min: 0, max: 40, step: 0.1, defaultValue: 3 },
  { key: "max_hold_hours", label: "Planned hold / max hold", group: "exit", section: "exit", use: "Closes the position after this long; also the hold used for the funding check.", unit: "h", kind: "number", min: 1, max: 720, step: 1, defaultValue: 48 },
];
