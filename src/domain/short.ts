import { z } from "zod";

/**
 * The Short (paper) strategy. Pure: no I/O, no clock read.
 *
 * PAPER ONLY. Kraken spot cannot short, and live shorting needs margin or
 * futures: leverage, and losses that can exceed the stake. This app never
 * uses either, so a short strategy can only Go paper; its Go live is refused
 * on the server and a database check refuses a live short position.
 *
 * Entry: the price at least `entry_pct` ABOVE the hourly mean, or RSI(14) at
 * or above `rsi_enter_above` (100 = off). Exits: stop-loss % above the entry,
 * take-profit % below it, an optional trailing stop that only moves down.
 */

export const SHORT_NAME = "Short (paper)";
export const SHORT_THEME =
  "Sells short in simulation when the price runs above its hourly average or RSI is overbought, and buys back at a take-profit below the entry or a stop-loss above it. Paper money only.";
export const SHORT_PAPER_ONLY_REASON =
  "Short (paper) is paper only. Kraken spot cannot short, and live shorting needs margin or futures, which means leverage and losses that can exceed the stake. This app does not allow either, so this strategy can only Go paper.";

export const shortParamsSchema = z
  .object({
    assets: z.array(z.enum(["BTC", "ETH", "SOL"])).min(1).default(["BTC", "ETH", "SOL"]),
    quote: z.enum(["USDC", "USD"]).default("USDC"),
    /** Enter when the bid is at least this % above the hourly mean. */
    entry_pct: z.number().finite().min(0.1).max(25).default(1.5),
    /** Or when RSI(14) of the hourly closes is at or above this. 100 = off. */
    rsi_enter_above: z.number().finite().min(50).max(100).default(70),
    /** Stop this % ABOVE the entry. */
    stop_loss_pct: z.number().finite().positive().max(50).default(5),
    /** Take-profit this % BELOW the entry. */
    take_profit_pct: z.number().finite().positive().max(90).default(3),
    /** Trailing stop distance above the low, %; null = off. */
    trailing_stop_pct: z.number().finite().positive().max(50).nullable().default(null),
    max_hold_hours: z.number().finite().positive().max(24 * 30).nullable().default(null),
    /** Net profit a max-hold cover must make after both fees and slippage, %. */
    min_profit_pct: z.number().finite().min(0).max(20).default(0.3),
    /** Cover at max hold even at a loss. */
    force_exit_at_max_hold: z.boolean().default(false),
    stake_usd: z.number().finite().positive().max(10_000).default(6),
    max_open_positions: z.number().int().positive().max(20).default(3),
    daily_cap_usd: z.number().finite().positive().max(100_000).default(150),
    slippage_bps: z.number().finite().min(0).max(500).default(50),
    /** Candles the mean and RSI are read from, minutes. */
    candle_interval_minutes: z.union([z.literal(15), z.literal(60), z.literal(240)]).default(60),
    /** How far back the mean looks, hours. */
    mean_lookback_hours: z.number().finite().positive().max(2880).default(20),
    rsi_period: z.number().int().min(2).max(50).default(14),
    /** "or": premium OR RSI opens a short; "and": both are needed. */
    entry_logic: z.enum(["or", "and"]).default("or"),
    /** Candles the exit check reads, minutes. */
    exit_candle_minutes: z.union([z.literal(1), z.literal(5), z.literal(15)]).default(5),
  })
  .refine((p) => p.daily_cap_usd >= p.stake_usd, { message: "The daily cap must be at least one trade's stake." })
  .refine((p) => {
    const bars = Math.round((p.mean_lookback_hours * 60) / p.candle_interval_minutes);
    return bars >= 5 && bars <= 700;
  }, { message: "mean_lookback_hours: the mean must cover 5 to 700 candles at the chosen candle interval" });

export type ShortParams = z.infer<typeof shortParamsSchema>;
export const SHORT_DEFAULTS: ShortParams = shortParamsSchema.parse({});

export function readShortParams(raw: unknown): ShortParams {
  const parsed = shortParamsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : SHORT_DEFAULTS;
}

export interface ShortCheck {
  readonly name: string;
  readonly pass: boolean;
  readonly text: string;
}

export interface ShortEntry {
  readonly pass: boolean;
  readonly trigger: "premium" | "rsi" | null;
  readonly premiumPct: number | null;
  readonly checks: readonly ShortCheck[];
  readonly line: string;
}

const tick = (b: boolean) => (b ? "✓" : "✗");

/** One pair's short entry checklist. Every check is listed with its value and limit. */
export function evaluateShortEntry(args: {
  readonly pairId: string;
  readonly mean: number | null;
  readonly bid: number | null;
  readonly ask: number | null;
  readonly rsi: number | null;
  readonly params: ShortParams;
  readonly openShorts: number;
  readonly spentTodayUsd: number;
  readonly pairBusy: boolean;
}): ShortEntry {
  const { params: p } = args;
  const checks: ShortCheck[] = [];
  if (args.mean === null || !(args.mean > 0) || args.bid === null || !(args.bid > 0)) {
    const text = "no usable price or mean: nothing is guessed";
    return { pass: false, trigger: null, premiumPct: null, checks: [{ name: "price", pass: false, text }], line: `${args.pairId} short: ${text} ✗` };
  }
  const premiumPct = ((args.bid - args.mean) / args.mean) * 100;
  const rsiOn = p.rsi_enter_above < 100;
  const byPremium = premiumPct >= p.entry_pct;
  const byRsi = rsiOn && args.rsi !== null && args.rsi >= p.rsi_enter_above;
  const both = p.entry_logic === "and" && rsiOn;
  const trigger = both ? (byPremium && byRsi ? "premium" : null) : byPremium ? "premium" : byRsi ? "rsi" : null;
  checks.push({
    name: "entry",
    pass: trigger !== null,
    text: `price ${premiumPct >= 0 ? "+" : ""}${premiumPct.toFixed(2)}% vs mean (needs ≥ +${p.entry_pct}%)${rsiOn ? ` ${both ? "and" : "or"} RSI ${args.rsi === null ? "not read" : args.rsi.toFixed(1)} (needs ≥ ${p.rsi_enter_above})` : " (RSI entry off)"}`,
  });
  const spreadBps = args.ask !== null && args.ask > 0 ? ((args.ask - args.bid) / ((args.ask + args.bid) / 2)) * 10_000 : null;
  checks.push({
    name: "slippage",
    pass: spreadBps !== null && spreadBps <= p.slippage_bps,
    text: `spread ${spreadBps === null ? "unknown" : `${spreadBps.toFixed(1)}bp`} (≤ ${p.slippage_bps}bp)`,
  });
  checks.push({ name: "open", pass: args.openShorts < p.max_open_positions, text: `open shorts ${args.openShorts}/${p.max_open_positions}` });
  checks.push({
    name: "daily",
    pass: args.spentTodayUsd + p.stake_usd <= p.daily_cap_usd + 1e-9,
    text: `today $${args.spentTodayUsd.toFixed(2)} + $${p.stake_usd} (≤ $${p.daily_cap_usd})`,
  });
  checks.push({ name: "pair", pass: !args.pairBusy, text: args.pairBusy ? "a short on this pair is already open" : "no short open on this pair" });
  const pass = checks.every((c) => c.pass);
  return {
    pass,
    trigger,
    premiumPct,
    checks,
    line: `${args.pairId} short (PAPER): ${checks.map((c) => `${c.text} ${tick(c.pass)}`).join("; ")}`,
  };
}

/** Units to short for a stake at a price, rounded down to the venue's lot; null when under the minimum. */
export function shortVolume(stakeUsd: number, price: number, lotDecimals: number, orderMin: number): number | null {
  if (!(stakeUsd > 0) || !(price > 0)) return null;
  const step = Math.pow(10, lotDecimals);
  const v = Math.floor((stakeUsd / price) * step) / step;
  return v > 0 && v >= orderMin ? v : null;
}

/** Realised USD of a covered short after fees on both legs. */
export function shortRealisedUsd(args: { qty: number; entry: number; cover: number; feeRate: number }): number {
  const proceeds = args.qty * args.entry * (1 - args.feeRate);
  const cost = args.qty * args.cover * (1 + args.feeRate);
  return proceeds - cost;
}
