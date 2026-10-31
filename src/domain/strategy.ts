import { SIGNAL_IDS, signalSpec } from "./signals";
import { z } from "zod";

/**
 * The holder's strategy. Pure: no I/O, no clock read, callers pass the time
 * in. One row is one rule; rules are evaluated in file order and the first
 * matching rule governs a market.
 *
 * Rows are validated hard and refused with a reason rather than coerced. A
 * clamped row would be a rule the holder never wrote.
 */

export const CANONICAL_HEADERS = [
  "asset",
  "direction",
  "min_days",
  "max_days",
  "min_liquidity_usd",
  "min_volume24h_usd",
  "edge_floor_points",
  "max_stake_usd",
  "max_shares",
  "outcome",
  "max_open_positions",
  "daily_cap_usd",
  "slippage_points",
  "notes",
] as const;

/**
 * Optional columns. Absent from a file, they default: the symbol cap to one
 * trade's stake and the bucket cap to half the daily cap, so an existing file keeps
 * working and still cannot put a whole day's budget into one opinion.
 */
export const OPTIONAL_HEADERS = [
  "max_symbol_exposure_usd",
  "max_bucket_exposure_usd",
  "slippage_bps",
  "spot_edge_floor_points",
  "take_profit_pct",
  "stop_loss_pct",
  "trailing_stop_pct",
  "max_hold_hours",
  "venue",
  "spot_entry",
  "rsi_buy_below",
  "rsi_sell_above",
  "candle_interval_minutes",
  "mean_lookback_hours",
  "rsi_period",
  "entry_logic",
  "max_spread_bps",
  "exit_candle_minutes",
  "min_profit_pct",
  "min_account_balance_usd",
] as const;

export type SpotEntry = "dip" | "breakout" | "both";

/** The entry side a spot rule uses. Absent = both, so a flat-but-rising market still offers entries. */
export function spotEntryOf(rule: Pick<StrategyRule, "spot_entry">): SpotEntry {
  return rule.spot_entry ?? "both";
}

/** RSI is read over 14 hourly closes, the same candles as the spot mean. */
export const RSI_PERIOD = 14;
/** Absent = 30: RSI at or below it is oversold, an extra way into a buy. */
export const DEFAULT_RSI_BUY_BELOW = 30;
/** Absent = 70: RSI at or above it is overbought, a sell for a position in profit after fees. */
export const DEFAULT_RSI_SELL_ABOVE = 70;

/** The RSI buy level a rule uses, or null when it is off (0). */
export function rsiBuyBelowOf(rule: { readonly rsi_buy_below?: number | null }): number | null {
  const v = rule.rsi_buy_below ?? DEFAULT_RSI_BUY_BELOW;
  return v > 0 ? v : null;
}

/** The RSI sell level a rule uses, or null when it is off (100). */
export function rsiSellAboveOf(rule: { readonly rsi_sell_above?: number | null }): number | null {
  const v = rule.rsi_sell_above ?? DEFAULT_RSI_SELL_ABOVE;
  return v < 100 ? v : null;
}

/** Exit columns. Any of them set puts the rule's buys on the positions/exits engine. */
export const EXIT_HEADERS = ["take_profit_pct", "stop_loss_pct", "trailing_stop_pct", "max_hold_hours", "rsi_sell_above"] as const;
export type RuleVenue = "kraken" | "robinhood" | "paper";


export const strategyRuleSchema = z
  .object({
    asset: z.enum(["BTC", "ETH", "SOL"]),
    direction: z.enum(["above", "below", "any"]),
    min_days: z.number().finite().min(0),
    max_days: z.number().finite().min(0),
    min_liquidity_usd: z.number().finite().min(0),
    min_volume24h_usd: z.number().finite().min(0),
    edge_floor_points: z.number().finite().min(0).max(50),
    max_stake_usd: z.number().finite().positive(),
    max_shares: z.number().int().positive(),
    outcome: z.enum(["yes", "no", "auto"]),
    /** Optional extra limit on open positions; null = no fixed limit (the account's risk budget decides). */
    max_open_positions: z.number().int().positive().nullable(),
    daily_cap_usd: z.number().finite().positive(),
    /** The widest book the rule will trade through, in cents. */
    slippage_points: z.number().finite().min(0).max(25),
    /**
     * The re-price tolerance, in basis points of the proposal price. Optional:
     * a file that predates it gets 50bp. Points cannot serve here: 2 points is
     * a third of a 6c share and nothing at all on a $60,000 bitcoin.
     */
    slippage_bps: z.number().finite().min(0).max(2000).nullable().default(null),
    notes: z.string(),
    /** Optional. Defaults to max_stake_usd (one position per coin): see symbolCapUsd. */
    max_symbol_exposure_usd: z.number().finite().positive().nullable().default(null),
    /** Optional. Defaults to half of daily_cap_usd: see bucketCapUsd. */
    max_bucket_exposure_usd: z.number().finite().positive().nullable().default(null),
    /**
     * The edge floor for Kraken spot, in percent away from fair value.
     * Optional, and it exists because the two venues do not measure the same
     * thing: 6 points on a 50c share is a large mispricing, while 6 percent
     * away from a twenty hour mean on bitcoin almost never happens. Absent,
     * the spot desk falls back to a quarter of edge_floor_points.
     */
    spot_edge_floor_points: z.number().finite().min(0).max(25).nullable().default(null),
    /** Sell everything this % above the entry. Optional; spot only. */
    take_profit_pct: z.number().finite().positive().max(500).nullable().default(null),
    /** Protective stop this % below the entry, placed at the venue after the buy fills. */
    stop_loss_pct: z.number().finite().positive().max(50).nullable().default(null),
    /** Trailing stop distance in %: the stop follows the high and never moves down. */
    trailing_stop_pct: z.number().finite().positive().max(50).nullable().default(null),
    /** Sell at market after this many hours. */
    max_hold_hours: z.number().finite().positive().max(24 * 365).nullable().default(null),
    /** Where this rule trades. Absent = the venue picked on My Desk. */
    venue: z.enum(["kraken", "robinhood", "paper"]).nullable().default(null),
    /**
     * Which side of the recent mean a spot buy may enter on: "dip" buys when
     * the price is the floor below it, "breakout" when it is the floor above
     * it, "both" takes either. Absent = both. Every entry is still a buy.
     */
    spot_entry: z.enum(["dip", "breakout", "both"]).nullable().default(null),
    /** RSI at or below this opens a buy even when the mean gap is short of the floor. Absent = 30, 0 = off. */
    rsi_buy_below: z.number().finite().min(0).max(100).nullable().default(null),
    /** RSI at or above this sells an app-opened position that is in profit after fees. Absent = 70, 100 = off. */
    rsi_sell_above: z.number().finite().min(0).max(100).nullable().default(null),
    /** Spot candles the mean and RSI are read from, minutes. Absent = 60 (hourly). */
    candle_interval_minutes: z.union([z.literal(15), z.literal(60), z.literal(240)]).nullish(),
    /** How far back the spot mean looks, hours. Absent = 20. */
    mean_lookback_hours: z.number().finite().positive().max(2880).nullish(),
    /** RSI period in candles. Absent = 14. */
    rsi_period: z.number().int().min(2).max(50).nullish(),
    /** "or": the mean gap OR RSI oversold opens a buy. "and": both are needed. Absent = or. */
    entry_logic: z.enum(["or", "and"]).nullish(),
    /** Widest bid-ask spread a spot buy accepts, bp. Absent = slippage_bps. */
    max_spread_bps: z.number().finite().min(0).max(2000).nullish(),
    /** Candles the exit check reads (stop, target, trailing), minutes. Absent = 5. */
    exit_candle_minutes: z.union([z.literal(1), z.literal(5), z.literal(15)]).nullish(),
    /** Net profit an RSI sell or max-hold sale must make after both fees and slippage, %. Absent = 0.3. */
    min_profit_pct: z.number().finite().min(0).max(20).nullish(),
    /** Minimum account balance the risk budget protects, USD. Absent = $10 or 30% of equity, whichever is higher. */
    min_account_balance_usd: z.number().finite().min(0).max(10_000_000).nullish(),
    /** Sell at max hold even at a loss. Absent = off: it keeps holding until the take-profit or a stop. */
    force_exit_at_max_hold: z.boolean().nullish(),
    /**
     * Entry order type (src/domain/maker-orders.ts). Absent = "market" (today's
     * marketable limit GTC). "limit_post_only" rests a post-only limit at the
     * bid and cancels it unfilled after cancel_after_bars signal bars.
     */
    entry_order_type: z.enum(["market", "limit_post_only"]).nullish(),
    cancel_after_bars: z.number().int().min(1).max(50).nullish(),
    /** Stationary stop from a % (stop_loss_pct) or ×ATR(14). Absent = %. */
    stop_mode: z.enum(["pct", "atr"]).nullish(),
    stop_atr_mult: z.number().finite().min(0.5).max(10).nullish(),
    /** Native Kraken trailing stop by % (trailing_stop_pct) or ×ATR(14). Absent = %. */
    trail_mode: z.enum(["pct", "atr"]).nullish(),
    trail_atr_mult: z.number().finite().min(0.5).max(10).nullish(),
    /** Place the trailing stop only once the high reaches entry + 1R. Absent = at once. */
    trail_start_after_r: z.boolean().nullish(),
    /**
     * Minimum entry score (0-1) from the walk-forward entry model. Enforced only
     * while the stored model passes the profitability gate; otherwise logged
     * (shadow). Absent = no threshold.
     */
    entry_score_min: z.number().finite().min(0).max(1).nullish(),
    /** Take-profit as a maker (post-only) limit. Absent = taker. take_profit_pct null = none (let winners run). */
    take_profit_post_only: z.boolean().nullish(),
    /** Optional signal filters (see src/domain/signals.ts). Absent = none: the rule behaves as before. */
    signal_filters: z
      .record(z.string(), z.object({ op: z.enum(["gte", "lte"]), value: z.number().finite() }).strict())
      .refine((o) => Object.keys(o).every((k) => SIGNAL_IDS.includes(k)), { message: "signal_filters: unknown signal" })
      .refine((o) => Object.entries(o).every(([k, v]) => { const s = signalSpec(k); return !s || (v.value >= s.min && v.value <= s.max); }), { message: "signal_filters: threshold out of range" })
      .nullish(),
  })
  .refine((r) => r.min_days <= r.max_days, {
    message: "min_days is greater than max_days",
  })
  .refine((r) => rsiBuyBelowOf(r) === null || rsiSellAboveOf(r) === null || rsiBuyBelowOf(r)! < rsiSellAboveOf(r)!, {
    message: "rsi_buy_below must be lower than rsi_sell_above",
  })
  .refine((r) => {
    const bars = meanBarsFor(r.mean_lookback_hours ?? DEFAULT_MEAN_LOOKBACK_HOURS, r.candle_interval_minutes ?? DEFAULT_SPOT_INTERVAL_MINUTES);
    return bars >= MIN_MEAN_BARS && bars <= MAX_MEAN_BARS;
  }, { message: "mean_lookback_hours: the mean must cover 5 to 700 candles at the chosen candle interval" });

export type StrategyRule = z.infer<typeof strategyRuleSchema>;

/* ---------------------------------------------------- spot indicator settings */

export const DEFAULT_SPOT_INTERVAL_MINUTES = 60;
export const DEFAULT_MEAN_LOOKBACK_HOURS = 20;
export const DEFAULT_EXIT_CANDLE_MINUTES = 5;
export const MIN_MEAN_BARS = 5;
/** Kraken returns about 720 candles per interval; 700 leaves room for the RSI warm-up. */
export const MAX_MEAN_BARS = 700;

export function meanBarsFor(hours: number, intervalMinutes: number): number {
  return Math.round((hours * 60) / intervalMinutes);
}

export interface SpotIndicatorSettings {
  readonly intervalMinutes: number;
  readonly meanBars: number;
  readonly rsiPeriod: number;
}

/** The candles, mean window and RSI period one spot rule reads. Absent fields take today's defaults (60m, 20 bars, RSI 14). */
export function spotIndicatorsOf(
  rule: Partial<Pick<StrategyRule, "candle_interval_minutes" | "mean_lookback_hours" | "rsi_period">>,
): SpotIndicatorSettings {
  const intervalMinutes = rule.candle_interval_minutes ?? DEFAULT_SPOT_INTERVAL_MINUTES;
  const bars = meanBarsFor(rule.mean_lookback_hours ?? DEFAULT_MEAN_LOOKBACK_HOURS, intervalMinutes);
  return {
    intervalMinutes,
    meanBars: Math.min(MAX_MEAN_BARS, Math.max(MIN_MEAN_BARS, bars)),
    rsiPeriod: rule.rsi_period ?? RSI_PERIOD,
  };
}

export function entryLogicOf(rule: Partial<Pick<StrategyRule, "entry_logic">>): "or" | "and" {
  return rule.entry_logic ?? "or";
}

/** The widest spread a spot buy accepts: its own column, else the re-price tolerance. */
export function maxSpreadBpsOf(rule: Pick<StrategyRule, "slippage_bps"> & Partial<Pick<StrategyRule, "max_spread_bps">>): number {
  return rule.max_spread_bps ?? slippageBps(rule);
}

export interface RejectedRow {
  readonly line: number;
  readonly raw: string;
  readonly reason: string;
}

export interface StrategyParse {
  readonly headersMatch: boolean;
  readonly headers: readonly string[];
  readonly rules: readonly StrategyRule[];
  readonly rejected: readonly RejectedRow[];
}

/** A minimal CSV reader: quoted fields, doubled quotes, no embedded newlines. */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function normaliseHeader(h: string): string {
  return h.trim().toLowerCase().replace(/\s+/g, "_");
}

/**
 * Cells arrive as strings from a CSV, as floats, strings or dates from a
 * spreadsheet, and as anything at all from the model. They are all narrowed
 * to a string here and then coerced by exactly one code path, so no format
 * gets its own lenient reading.
 */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof Date) return value.toISOString();
  return String(value).trim();
}

function num(value: string | undefined): number | null {
  if (value === undefined) return null;
  const cleaned = value.replace(/[$,%\s]/g, "").replace(/_/g, "");
  if (cleaned === "") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** Validate one already-mapped row object. */
export function validateRule(
  raw: Record<string, unknown>,
): { ok: true; rule: StrategyRule } | { ok: false; reason: string } {
  const parsed = strategyRuleSchema.safeParse(raw);
  if (parsed.success) return { ok: true, rule: parsed.data };
  const issue = parsed.error.issues[0];
  return {
    ok: false,
    reason: issue ? `${issue.path.join(".") || "row"}: ${issue.message}` : "row failed validation",
  };
}

function coerceRow(record: Record<string, unknown>): Record<string, unknown> {
  const t = (k: string) => cellText(record[k]);
  return {
    asset: t("asset").toUpperCase(),
    direction: (t("direction") || "any").toLowerCase(),
    min_days: num(t("min_days")),
    max_days: num(t("max_days")),
    min_liquidity_usd: num(t("min_liquidity_usd")),
    min_volume24h_usd: num(t("min_volume24h_usd")),
    edge_floor_points: num(t("edge_floor_points")),
    max_stake_usd: num(t("max_stake_usd")),
    max_shares: num(t("max_shares")),
    outcome: (t("outcome") || "auto").toLowerCase(),
    max_open_positions: num(t("max_open_positions")),
    daily_cap_usd: num(t("daily_cap_usd")),
    slippage_points: num(t("slippage_points")),
    slippage_bps: num(t("slippage_bps")),
    notes: t("notes"),
    max_symbol_exposure_usd: num(t("max_symbol_exposure_usd")),
    max_bucket_exposure_usd: num(t("max_bucket_exposure_usd")),
    spot_edge_floor_points: num(t("spot_edge_floor_points")),
    take_profit_pct: num(t("take_profit_pct")),
    stop_loss_pct: num(t("stop_loss_pct")),
    trailing_stop_pct: num(t("trailing_stop_pct")),
    max_hold_hours: num(t("max_hold_hours")),
    venue: t("venue") === "" ? null : t("venue").toLowerCase(),
    spot_entry: t("spot_entry") === "" ? null : t("spot_entry").toLowerCase(),
    rsi_buy_below: num(t("rsi_buy_below")),
    rsi_sell_above: num(t("rsi_sell_above")),
    candle_interval_minutes: num(t("candle_interval_minutes")),
    mean_lookback_hours: num(t("mean_lookback_hours")),
    rsi_period: num(t("rsi_period")),
    entry_logic: t("entry_logic") === "" ? null : t("entry_logic").toLowerCase(),
    max_spread_bps: num(t("max_spread_bps")),
    exit_candle_minutes: num(t("exit_candle_minutes")),
    min_profit_pct: num(t("min_profit_pct")),
    min_account_balance_usd: num(t("min_account_balance_usd")),
  };
}

/** True when the rule carries any exit, the RSI sell included: its buys go on the positions/exits engine. */
export function ruleHasExits(
  rule: Pick<StrategyRule, "take_profit_pct" | "stop_loss_pct" | "trailing_stop_pct" | "max_hold_hours"> & { readonly rsi_sell_above?: number | null },
): boolean {
  return rule.take_profit_pct !== null || rule.stop_loss_pct !== null || rule.trailing_stop_pct !== null || rule.max_hold_hours !== null || rsiSellAboveOf(rule) !== null;
}

/** The venue a user strategy trades on: the first rule's venue column, or the one set on My Desk. */
export function strategyVenueOf(rules: readonly Pick<StrategyRule, "venue">[]): RuleVenue | null {
  return rules.find((r) => r.venue !== null)?.venue ?? null;
}

/** The floor the spot desk works to. See spot_edge_floor_points. */
export function spotEdgeFloorPoints(
  rule: Pick<StrategyRule, "edge_floor_points" | "spot_edge_floor_points">,
): number {
  return rule.spot_edge_floor_points ?? rule.edge_floor_points / 4;
}

/**
 * One row of any of the three formats, before validation. `problem` is set by
 * a reader that already knows the row cannot be trusted: an unevaluated
 * formula cell, say: and the row is refused with that reason rather than
 * guessed at.
 */
export interface RawStrategyRow {
  readonly line: number;
  readonly raw: string;
  readonly record: Record<string, unknown>;
  readonly problem?: string | undefined;
}

/**
 * The single validator. CSV, spreadsheet and plain English all end up here;
 * nothing is clamped and nothing is dropped silently.
 */
export function rulesFromRows(rows: readonly RawStrategyRow[]): {
  rules: StrategyRule[];
  rejected: RejectedRow[];
} {
  const rules: StrategyRule[] = [];
  const rejected: RejectedRow[] = [];
  for (const row of rows) {
    if (row.problem) {
      rejected.push({ line: row.line, raw: row.raw, reason: row.problem });
      continue;
    }
    const result = validateRule(coerceRow(row.record));
    if (result.ok) rules.push(result.rule);
    else rejected.push({ line: row.line, raw: row.raw, reason: result.reason });
  }
  return { rules, rejected };
}

/** Parse a CSV whose headers are the canonical ones. */
export function parseStrategyCsv(text: string): StrategyParse {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) {
    return { headersMatch: false, headers: [], rules: [], rejected: [] };
  }
  const headers = splitCsvLine(lines[0]!).map(normaliseHeader);
  const headersMatch = CANONICAL_HEADERS.every((h) => headers.includes(h));
  if (!headersMatch) return { headersMatch, headers, rules: [], rejected: [] };

  const rows: RawStrategyRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const raw = lines[i]!;
    const cells = splitCsvLine(raw);
    const record: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      record[h] = cells[idx] ?? "";
    });
    rows.push({ line: i + 1, raw, record });
  }
  const { rules, rejected } = rulesFromRows(rows);
  return { headersMatch, headers, rules, rejected };
}


/** What a market has to offer a rule for the rule to govern it. */
export interface MarketFacts {
  readonly symbol: string;
  /** "above" | "below" for terminal and barrier shapes; null for a corridor. */
  readonly direction: "above" | "below" | null;
  readonly daysToExpiry: number;
  readonly liquidityUsd: number | null;
  readonly volume24hUsd: number | null;
  /** Best ask minus best bid, in cents. */
  readonly spreadCents: number;
  /** Displayed depth on both sides of the book, in dollars. */
  readonly depthUsd: number;
}

export interface RuleMatch {
  readonly index: number;
  readonly rule: StrategyRule;
}

export interface RuleMiss {
  readonly reason: string;
  /** Set when a rule did govern the market and one of its own limits refused it. */
  readonly index?: number;
}

/** The first rule in file order that governs this market, or why none do. */
export function matchRule(
  rules: readonly StrategyRule[],
  facts: MarketFacts,
): RuleMatch | RuleMiss {
  let lastReason = "no rule in the strategy covers this market";
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i]!;
    if (r.asset !== facts.symbol) {
      lastReason = `no rule covers ${facts.symbol}`;
      continue;
    }
    if (r.direction !== "any" && facts.direction !== r.direction) {
      lastReason = `rule ${i + 1} wants ${r.direction} questions`;
      continue;
    }
    if (facts.daysToExpiry < r.min_days || facts.daysToExpiry > r.max_days) {
      lastReason = `${facts.daysToExpiry.toFixed(1)}d to expiry is outside the ${r.min_days}-${r.max_days}d window`;
      continue;
    }
    // This rule governs the market (rule order). Its own limits now refuse
    // or pass it; a later, looser rule never gets a second go.
    if (r.min_liquidity_usd > 0) {
      if (facts.liquidityUsd === null) {
        return { index: i, reason: "the venue reported no liquidity figure, and the rule sets a liquidity floor" };
      }
      if (facts.liquidityUsd < r.min_liquidity_usd) {
        return { index: i, reason: `liquidity $${Math.round(facts.liquidityUsd).toLocaleString("en-US")} is under the $${r.min_liquidity_usd.toLocaleString("en-US")} floor` };
      }
    }
    if (r.min_volume24h_usd > 0) {
      if (facts.volume24hUsd === null) {
        return { index: i, reason: "the venue reported no 24h volume, and the rule sets a volume floor" };
      }
      if (facts.volume24hUsd < r.min_volume24h_usd) {
        return { index: i, reason: `24h volume $${Math.round(facts.volume24hUsd).toLocaleString("en-US")} is under the $${r.min_volume24h_usd.toLocaleString("en-US")} floor` };
      }
    }
    if (facts.spreadCents > r.slippage_points) {
      return { index: i, reason: `the book is ${facts.spreadCents.toFixed(1)}c wide, past rule ${i + 1}'s ${r.slippage_points}pt slippage tolerance` };
    }
    if (r.min_liquidity_usd > 0 && facts.depthUsd < r.min_liquidity_usd) {
      return { index: i, reason: `displayed depth $${Math.round(facts.depthUsd).toLocaleString("en-US")} is under the $${r.min_liquidity_usd.toLocaleString("en-US")} floor` };
    }
    return { index: i, rule: r };
  }
  return { reason: lastReason };
}

export interface EffectiveFloor {
  readonly points: number;
  readonly strategyPoints: number;
  readonly calibratedPoints: number;
  readonly bound: "strategy" | "calibrated";
}

/**
 * The calibrated floor can only ever raise the bar. A strategy file must not
 * be able to talk a losing book into accepting a smaller edge.
 */
export function effectiveEdgeFloor(
  strategyPoints: number,
  calibratedPoints: number,
): EffectiveFloor {
  const points = Math.max(strategyPoints, calibratedPoints);
  return {
    points,
    strategyPoints,
    calibratedPoints,
    bound: calibratedPoints > strategyPoints ? "calibrated" : "strategy",
  };
}

export const EXAMPLE_CSV = `${CANONICAL_HEADERS.join(",")}
BTC,above,1,21,20000,5000,6,50,200,auto,3,150,3,short-dated bitcoin thresholds
ETH,any,2,30,10000,2500,8,40,150,auto,2,100,4,ether with a wider floor
`;

/**
 * Every strategy trades real money. There is one book.
 */
export type StrategyMode = "live";

export const STRATEGY_MODES: readonly StrategyMode[] = ["live"];

export function isStrategyMode(v: unknown): v is StrategyMode {
  return v === "live";
}

/** The template's column order, which is what the shipped files contain. */
export const TEMPLATE_HEADERS = [
  "asset",
  "direction",
  "min_days",
  "max_days",
  "min_liquidity_usd",
  "min_volume24h_usd",
  "edge_floor_points",
  "max_stake_usd",
  "max_shares",
  "outcome",
  "max_open_positions",
  "daily_cap_usd",
  "slippage_points",
  "slippage_bps",
  "max_symbol_exposure_usd",
  "max_bucket_exposure_usd",
  "notes",
] as const;

/** The re-price tolerance a rule actually gets. 50bp when the file was silent. */
export const DEFAULT_SLIPPAGE_BPS = 50;

export function slippageBps(rule: Pick<StrategyRule, "slippage_bps"> | null): number {
  return rule?.slippage_bps ?? DEFAULT_SLIPPAGE_BPS;
}
