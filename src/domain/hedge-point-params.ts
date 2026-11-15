import type { ParamSpec, ParamValue } from "./strategy-params";
import { HEDGE_ASSETS, type HedgeParams } from "./hedge-point";

/**
 * Every setting The Hedge Point's evaluator reads, for the strategy page.
 * The server validates the whole object (finite, positive, partial fractions
 * sum to 1, risk within the mandate, unknown fields rejected). Variant,
 * venue, version and the shorts acknowledgment are set by the server.
 */


export function hedgeParamSpecs(p: Pick<HedgeParams, "variant" | "venue">): ParamSpec[] {
  const full = p.variant === "full";
  const specs: ParamSpec[] = [
    { key: "assets", label: "Markets", group: "entry", section: "signal", use: "Coins traded, vs the quote below on Kraken. Full mode has dealer data for BTC and ETH only; SOL shows Awaiting data.", unit: "", kind: "multi", options: HEDGE_ASSETS.map((a) => ({ value: a, label: a })), defaultValue: [...HEDGE_ASSETS] },
    { key: "quote", label: "Quote", group: "entry", section: "signal", use: "USDC pairs, or USD pairs.", unit: "", kind: "select", options: [{ value: "USDC", label: "USDC" }, { value: "USD", label: "USD" }], defaultValue: "USDC" },
    { key: "atr_period", label: "ATR period", group: "entry", section: "signal", use: "Wilder ATR on completed 1-minute bars, seeded with the mean of the first N true ranges.", unit: "bars", kind: "number", min: 2, max: 100, step: 1, integer: true, defaultValue: 14 },
    { key: "min_bars", label: "Bars before any entry", group: "entry", section: "signal", use: "No entry until this many completed bars are stored.", unit: "bars", kind: "number", min: 50, max: 1000, step: 1, integer: true, defaultValue: 50 },
    { key: "level_proximity_atr", label: "Level proximity", group: "entry", section: "signal", use: "A setup arms when price trades within this distance of the level.", unit: "ATR", kind: "number", min: 0.01, max: 5, step: 0.01, defaultValue: 0.25 },
    { key: "break_buffer_atr", label: "Break / reclaim buffer", group: "entry", section: "signal", use: "A close must clear the level by this much.", unit: "ATR", kind: "number", min: 0.01, max: 5, step: 0.01, defaultValue: 0.1 },
    { key: "invalidation_atr", label: "Invalidation", group: "entry", section: "signal", use: "An armed long is cancelled on a close this far below the level (mirrored for shorts).", unit: "ATR", kind: "number", min: 0.01, max: 5, step: 0.01, defaultValue: 0.5 },
    { key: "flow_threshold", label: "Flow threshold F", group: "entry", section: "signal", use: "F = (aggressive buy − sell notional) / total on the bar. Longs need F at or above +this; shorts at or below −this.", unit: "", kind: "number", min: 0.01, max: 1, step: 0.01, defaultValue: 0.2 },
    { key: "min_rv", label: "Minimum relative volume", group: "entry", section: "signal", use: "RV = the bar's notional ÷ the mean of the previous bars' notional.", unit: "×", kind: "number", min: 0.01, max: 50, step: 0.01, defaultValue: 1.2 },
    { key: "rv_lookback", label: "RV lookback", group: "entry", section: "signal", use: "Bars in the RV average.", unit: "bars", kind: "number", min: 5, max: 200, step: 1, integer: true, defaultValue: 20 },
    { key: "setup_expiry_bars", label: "Setup expiry", group: "entry", section: "signal", use: "An armed setup is cancelled after this many bars.", unit: "bars", kind: "number", min: 1, max: 60, step: 1, integer: true, defaultValue: 5 },
    { key: "market_data_age_s", label: "Market data age", group: "entry", section: "signal", use: "The entry quote must be this fresh.", unit: "s", kind: "number", min: 1, max: 300, step: 1, defaultValue: 5 },
    { key: "max_spread_bps", label: "Max spread", group: "entry", section: "caps", use: "No entry when the bid-ask spread is wider.", unit: "bp", kind: "number", min: 0.1, max: 500, step: 0.1, defaultValue: 20 },
    { key: "entry_order_type", label: "Entry order type", group: "entry", section: "caps", use: "Market: the limit at the signal close, as before. Limit (maker, post-only): the same price, never allowed to take liquidity.", unit: "", kind: "select", options: [{ value: "market", label: "Market" }, { value: "limit_post_only", label: "Limit (maker, post-only)" }], defaultValue: "market" },
    { key: "cancel_after_bars", label: "Cancel unfilled limit after", group: "entry", section: "caps", use: "Limit entries only: cancelled after this many 1-minute bars and logged as missed; a partial fill keeps what filled.", unit: "bars", kind: "number", min: 1, max: 50, step: 1, integer: true, defaultValue: 3 },
    { key: "slippage_bps", label: "Price protection / slippage", group: "entry", section: "caps", use: "Cancel rather than chase if the price ran past the signal close by more than this; also the paper fill slippage.", unit: "bp", kind: "number", min: 0, max: 500, step: 1, defaultValue: 10 },
    { key: "min_rr", label: "Minimum target/risk", group: "entry", section: "caps", use: "R = |entry − stop|. No entry when the target is less than this many R, or an opposing level lies before it.", unit: "R", kind: "number", min: 0.1, max: 20, step: 0.1, defaultValue: 2 },
    { key: "risk_per_trade_pct", label: "Risk per trade", group: "entry", section: "caps", use: "Qty = this share of equity ÷ (stop distance + round-trip fees and slippage per unit), rounded down to the lot.", unit: "% equity", kind: "number", min: 0.01, max: 2, step: 0.01, defaultValue: 0.25 },
    { key: "allocated_equity_usd", label: "Allocated equity", group: "entry", section: "caps", use: "Equity the risk is sized from. Live: never more than the Kraken account.", unit: "$", kind: "number", min: 1, max: 100_000_000, step: 1, blank: "blank = the connected Kraken account's equity", defaultValue: null },
    { key: "max_stake_usd", label: "Per Trade Amount in USD", group: "entry", section: "caps", use: "The most one entry costs.", unit: "$", kind: "number", min: 0.01, max: 100_000, step: 0.01, defaultValue: 25 },
    { key: "daily_cap_usd", label: "Daily cap", group: "entry", section: "caps", use: "The most bought in one UTC day.", unit: "$", kind: "number", min: 0.01, max: 1_000_000, step: 0.01, defaultValue: 100 },
    { key: "max_open_positions", label: "Max open positions", group: "entry", section: "caps", use: "Across this strategy; always one per instrument.", unit: "", kind: "number", min: 1, max: 3, step: 1, integer: true, defaultValue: 1 },
    { key: "min_account_balance_usd", label: "Minimum account balance", group: "entry", section: "caps", use: "Live: the account risk budget keeps equity minus every open worst case at or above this.", unit: "$", kind: "number", min: 0, max: 100_000_000, step: 0.01, blank: "blank = $10 or 30% of equity, whichever is higher", defaultValue: null },
    { key: "daily_loss_pct", label: "Daily strategy loss ceiling", group: "entry", section: "caps", use: "Entries stop for the UTC day once realised losses reach this share of equity; exits keep running.", unit: "% equity", kind: "number", min: 0.01, max: 10, step: 0.01, defaultValue: 1 },
    { key: "cooldown_bars", label: "Re-entry cooldown", group: "entry", section: "caps", use: "Bars to wait after a position closes.", unit: "bars", kind: "number", min: 0, max: 240, step: 1, integer: true, defaultValue: 5 },
    { key: "stop_method", label: "Stop method", group: "exit", section: "exit", use: "Structure + ATR: beyond the setup's extreme by the buffer. ATR-only: entry ∓ N ATR. Fixed: entry ∓ %.", unit: "", kind: "select", options: [{ value: "structure_atr", label: "Structure + ATR" }, { value: "atr", label: "ATR only" }, { value: "fixed_pct", label: "Fixed %" }], defaultValue: "structure_atr" },
    { key: "stop_buffer_atr", label: "Structure stop buffer", group: "exit", section: "exit", use: "Beyond the setup low (or high) or the retest extreme.", unit: "ATR", kind: "number", min: 0.01, max: 5, step: 0.01, defaultValue: 0.25 },
    { key: "atr_stop_mult", label: "ATR-only stop", group: "exit", section: "exit", use: "Used when the stop method is ATR only.", unit: "ATR", kind: "number", min: 0.01, max: 10, step: 0.01, defaultValue: 1 },
    { key: "fixed_stop_pct", label: "Fixed stop", group: "exit", section: "exit", use: "Used when the stop method is Fixed %.", unit: "%", kind: "number", min: 0.01, max: 20, step: 0.01, defaultValue: 1 },
    { key: "take_profit", label: "Take-profit", group: "exit", section: "exit", use: "Single target at N R, a fixed %, or two partials.", unit: "", kind: "select", options: [{ value: "single_r", label: "Single, in R" }, { value: "fixed_pct", label: "Fixed %" }, { value: "partial", label: "Partial: two targets" }], defaultValue: "single_r" },
    { key: "target_r", label: "Target", group: "exit", section: "exit", use: "Single target: entry ± this many R.", unit: "R", kind: "number", min: 0.1, max: 20, step: 0.1, defaultValue: 2 },
    { key: "fixed_target_pct", label: "Fixed target", group: "exit", section: "exit", use: "Used when the take-profit is Fixed %.", unit: "%", kind: "number", min: 0.01, max: 50, step: 0.01, defaultValue: 2 },
    { key: "partial_first_r", label: "First partial at", group: "exit", section: "exit", use: "Partial take-profit: first target.", unit: "R", kind: "number", min: 0.1, max: 20, step: 0.1, defaultValue: 1 },
    { key: "partial_first_fraction", label: "First partial size", group: "exit", section: "exit", use: "Share of the position sold at the first target. The two shares must add to 1.", unit: "fraction", kind: "number", min: 0.01, max: 0.99, step: 0.01, defaultValue: 0.5 },
    { key: "partial_second_r", label: "Second partial at", group: "exit", section: "exit", use: "Partial take-profit: final target.", unit: "R", kind: "number", min: 0.1, max: 20, step: 0.1, defaultValue: 2 },
    { key: "partial_second_fraction", label: "Second partial size", group: "exit", section: "exit", use: "The rest of the position.", unit: "fraction", kind: "number", min: 0.01, max: 0.99, step: 0.01, defaultValue: 0.5 },
    { key: "breakeven_enabled", label: "Breakeven stop", group: "exit", section: "exit", use: "Move the stop to entry plus both fees and slippage once the trade reaches the trigger.", unit: "", kind: "toggle", defaultValue: false },
    { key: "breakeven_at_r", label: "Breakeven trigger", group: "exit", section: "exit", use: "Favourable move that arms the breakeven stop.", unit: "R", kind: "number", min: 0.1, max: 20, step: 0.1, defaultValue: 1 },
    { key: "trailing_enabled", label: "Trailing stop", group: "exit", section: "exit", use: "After the trigger, the stop trails the best price by N ATR and only tightens.", unit: "", kind: "toggle", defaultValue: false },
    { key: "trailing_after_r", label: "Trailing trigger", group: "exit", section: "exit", use: "Favourable move that starts the trail.", unit: "R", kind: "number", min: 0.1, max: 20, step: 0.1, defaultValue: 1.5 },
    { key: "trailing_atr", label: "Trailing distance", group: "exit", section: "exit", use: "Distance behind the best price.", unit: "ATR", kind: "number", min: 0.01, max: 10, step: 0.01, defaultValue: 1 },
    { key: "max_hold_minutes", label: "Max hold", group: "exit", section: "exit", use: "Exit at market after this long.", unit: "min", kind: "number", min: 1, max: 1440, step: 1, integer: true, defaultValue: 60 },
  ];
  if (full) {
    specs.splice(11, 0,
      { key: "dealer_feed_age_s", label: "Dealer feed age", group: "entry", section: "signal", use: "The stored Deribit snapshot must be this fresh; older = no new setups.", unit: "s", kind: "number", min: 1, max: 3600, step: 1, defaultValue: 60 },
      { key: "max_basis_bps", label: "Max basis", group: "entry", section: "signal", use: "Skip when the Kraken mid and the Deribit index differ by more than this.", unit: "bp", kind: "number", min: 0.1, max: 1000, step: 0.1, defaultValue: 25 },
      { key: "gex_neutral_band_pct", label: "Gamma neutral band", group: "entry", section: "signal", use: "Net GEX within this share of gross GEX is neutral: no new entries.", unit: "%", kind: "number", min: 0.1, max: 100, step: 0.1, defaultValue: 10 },
      { key: "gex_top_strikes", label: "Key strikes", group: "entry", section: "signal", use: "The largest absolute-GEX strikes used as levels, with the call wall, put wall and zero-gamma flip.", unit: "", kind: "number", min: 1, max: 20, step: 1, integer: true, defaultValue: 5 },
      { key: "gex_sign_convention", label: "Dealer sign convention", group: "entry", section: "signal", use: "An ASSUMPTION about who holds the options; it is not observed.", unit: "", kind: "select", options: [{ value: "dealer_short_calls_long_puts", label: "Dealers short calls, long puts (standard)" }, { value: "dealer_long_calls_short_puts", label: "Dealers long calls, short puts" }], defaultValue: "dealer_short_calls_long_puts" },
    );
  } else {
    specs.splice(11, 0,
      { key: "flow_level_lookback", label: "Prior-bars level lookback", group: "entry", section: "signal", use: "The prior N-bar high and low are levels, with the prior UTC day's high and low.", unit: "bars", kind: "number", min: 5, max: 500, step: 1, integer: true, defaultValue: 20 },
      { key: "flow_setups", label: "Setups used", group: "entry", section: "signal", use: "Without dealer data there is no regime: choose reversals, breakout-retests, or both (conflicts hold).", unit: "", kind: "select", options: [{ value: "both", label: "Both" }, { value: "reversal", label: "Reversals only" }, { value: "breakout", label: "Breakout-retest only" }], defaultValue: "both" },
    );
  }
  if (p.venue === "kalshi") {
    specs.push({ key: "direction", label: "Direction", group: "entry", section: "signal", use: "Long and short needs the Kalshi acknowledgments below. Paper only.", unit: "", kind: "select", options: [{ value: "long_only", label: "Long only" }, { value: "long_short", label: "Long and short (paper)" }], defaultValue: "long_only" });
  }
  return specs;
}

export function hedgeValues(p: HedgeParams): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const s of hedgeParamSpecs(p)) out[s.key] = ((p as unknown as Record<string, ParamValue>)[s.key] ?? s.defaultValue) as ParamValue;
  return out;
}

/** Editor values → the settings object the server validates (only editable keys). */
export function hedgePatch(values: Record<string, unknown>, p: Pick<HedgeParams, "variant" | "venue">): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const s of hedgeParamSpecs(p)) {
    const v = values[s.key];
    if (s.kind === "toggle") out[s.key] = v === true || v === "true";
    else if (s.kind === "multi") out[s.key] = Array.isArray(v) ? v : [];
    else if (s.kind === "select") out[s.key] = typeof s.defaultValue === "number" ? Number(v) : v;
    else out[s.key] = v === null || v === "" || v === undefined ? (s.blank ? null : Number.NaN) : Number(v);
  }
  return out;
}

export const HEDGE_FIXED_NOTES: readonly string[] = [
  "Timeframe: completed 1-minute UTC bars; entries once per completed bar, exits checked every minute plus a native Kraken stop on live positions.",
  "Order flow is measured from Kraken public Trades (aggressor side per trade); it is never inferred from candles. A bar with no trades has no F.",
  "One setup per instrument; conflicting signals hold. A changed regime, stale data, invalidation or expiry cancels an armed setup.",
  "Gamma changes block new setups and never force an exit; losing the options feed never removes a stop.",
  "A paper candle that touches both the stop and the target counts as the stop.",
  "Saved settings are immutable numbered versions; an open position keeps the exit plan of the version it entered on.",
];
