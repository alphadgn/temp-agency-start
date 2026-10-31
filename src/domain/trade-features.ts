/**
 * Indicator snapshots per trade, and what they say about past results.
 * Pure: no I/O. The server stores one `entry` snapshot when a position is
 * created and one `exit` snapshot per sale; this module turns those rows into
 * win rate and average P&L by bucket, and into at most one deterministic
 * suggestion. It never changes a setting: a suggestion is a holder choice.
 */

import type { Suggestion } from "./risk-review";

/** Every indicator value and threshold used at entry. null = not used by that strategy, or not read. */
export interface EntryFeatures {
  readonly price: number | null;
  readonly mean: number | null;
  /** % from the mean, positive on the entry side (dip below or breakout above). */
  readonly distance_pct: number | null;
  readonly entry_side: "dip" | "breakout" | "premium" | "pullback" | null;
  readonly trigger: string | null;
  readonly rsi: number | null;
  readonly rsi_period: number | null;
  readonly ema_fast: number | null;
  readonly ema_slow: number | null;
  readonly vwap: number | null;
  readonly spread_bps: number | null;
  readonly volume24h_usd: number | null;
  readonly depth_usd: number | null;
  readonly fee_rate: number;
  readonly stake_usd: number | null;
  readonly stop: number | null;
  readonly target: number | null;
  readonly candle_interval_minutes: number | null;
  readonly mean_lookback_hours: number | null;
  /** Thresholds in force: floor %, RSI levels, caps. */
  readonly thresholds: Readonly<Record<string, number | string | boolean | null>>;
  /** Entry-score model inputs read at the decision (src/domain/entry-features.ts), for monthly walk-forward retraining. */
  readonly model_features?: Readonly<Record<string, number | null>> | undefined;
  /** The entry score at the decision, the model row it came from, and whether it was enforced (false = shadow). */
  readonly entry_score?: number | null | undefined;
  readonly entry_model_id?: string | null | undefined;
  readonly entry_score_enforced?: boolean | undefined;
}

export interface ExitOutcome {
  readonly pnl_pct: number | null;
  readonly pnl_usd: number | null;
  readonly hold_hours: number | null;
  readonly exit_reason: string;
  readonly closed: boolean;
}

/** One closed trade: its entry snapshot joined to its final exit. */
export interface ClosedTrade {
  readonly pair: string;
  readonly mode: string;
  readonly entry: Partial<EntryFeatures>;
  readonly outcome: ExitOutcome;
}

export interface BucketStat {
  readonly bucket: string;
  readonly trades: number;
  readonly wins: number;
  /** 0..100 */
  readonly winRate: number;
  readonly avgPnlPct: number;
}

export interface WhatsWorking {
  readonly closedTrades: number;
  readonly overall: BucketStat | null;
  readonly byRsi: readonly BucketStat[];
  readonly byDistance: readonly BucketStat[];
  readonly byPair: readonly BucketStat[];
  readonly byExitReason: readonly BucketStat[];
}

/** RSI at entry in 5-point bands: "20–25", "25–30", ... */
export function rsiBucket(rsi: number | null | undefined): string | null {
  if (rsi === null || rsi === undefined || !Number.isFinite(rsi)) return null;
  const lo = Math.max(0, Math.min(95, Math.floor(rsi / 5) * 5));
  return `${lo}–${lo + 5}`;
}

const DISTANCE_EDGES = [0, 0.5, 1, 1.5, 2, 3, 5, 10] as const;

/** Distance from the mean at entry: 0–0.5, 0.5–1, 1–1.5, 1.5–2, 2–3, 3–5, 5–10, 10+ (%). */
export function distanceBucket(pct: number | null | undefined): string | null {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return null;
  const a = Math.abs(pct);
  for (let i = 0; i < DISTANCE_EDGES.length - 1; i++) {
    if (a < DISTANCE_EDGES[i + 1]!) return `${DISTANCE_EDGES[i]}–${DISTANCE_EDGES[i + 1]}%`;
  }
  return "10%+";
}

/** Lower and upper bound of a bucket label ("1.5–2%" -> [1.5, 2]). */
export function bucketBounds(label: string): [number, number | null] {
  const m = /^(\d+(?:\.\d+)?)(?:–(\d+(?:\.\d+)?))?/.exec(label);
  if (!m) return [0, null];
  return [Number(m[1]), m[2] === undefined ? null : Number(m[2])];
}

function stat(bucket: string, trades: readonly ClosedTrade[]): BucketStat {
  const pnl = trades.map((t) => t.outcome.pnl_pct ?? 0);
  const wins = pnl.filter((p) => p > 0).length;
  return {
    bucket,
    trades: trades.length,
    wins,
    winRate: trades.length === 0 ? 0 : Math.round((wins / trades.length) * 1000) / 10,
    avgPnlPct: trades.length === 0 ? 0 : Math.round((pnl.reduce((s, p) => s + p, 0) / trades.length) * 100) / 100,
  };
}

function groupBy(trades: readonly ClosedTrade[], key: (t: ClosedTrade) => string | null): BucketStat[] {
  const m = new Map<string, ClosedTrade[]>();
  for (const t of trades) {
    const k = key(t);
    if (k === null) continue;
    m.set(k, [...(m.get(k) ?? []), t]);
  }
  return [...m.entries()].map(([k, v]) => stat(k, v)).sort((a, b) => bucketBounds(a.bucket)[0] - bucketBounds(b.bucket)[0] || a.bucket.localeCompare(b.bucket));
}

/** Only trades with a known P&L count; an unknown result is excluded, never valued at a guess. */
export function whatsWorking(trades: readonly ClosedTrade[]): WhatsWorking {
  const known = trades.filter((t) => t.outcome.closed && t.outcome.pnl_pct !== null && Number.isFinite(t.outcome.pnl_pct));
  return {
    closedTrades: known.length,
    overall: known.length === 0 ? null : stat("all", known),
    byRsi: groupBy(known, (t) => rsiBucket(t.entry.rsi)),
    byDistance: groupBy(known, (t) => distanceBucket(t.entry.distance_pct)),
    byPair: groupBy(known, (t) => t.pair),
    byExitReason: groupBy(known, (t) => t.outcome.exit_reason),
  };
}

export const MIN_CLOSED_FOR_SUGGESTION = 20;
export const MIN_BUCKET_TRADES = 5;
/** A bucket "clearly underperforms": it loses on average and wins at least this many points less often than overall. */
export const UNDERPERFORM_POINTS = 20;

function underperforms(b: BucketStat, overall: BucketStat): boolean {
  return b.trades >= MIN_BUCKET_TRADES && b.avgPnlPct < 0 && b.winRate <= overall.winRate - UNDERPERFORM_POINTS;
}

/**
 * At most one suggestion from history, for a setting that would avoid the
 * worst underperforming bucket. Needs 20 closed trades. Never applied by the
 * app: the caller labels it "holder choice".
 */
export function historySuggestion(w: WhatsWorking, rule: { readonly spot_edge_floor_points?: number | null; readonly rsi_buy_below?: number | null }): Suggestion | null {
  if (w.closedTrades < MIN_CLOSED_FOR_SUGGESTION || w.overall === null) return null;
  const overall = w.overall;
  const evidence = (b: BucketStat) =>
    `${b.trades} closed trades with ${b.bucket} won ${b.winRate}% (average ${b.avgPnlPct}%) against ${overall.winRate}% (average ${overall.avgPnlPct}%) over all ${overall.trades}`;
  const dist = [...w.byDistance].filter((b) => underperforms(b, overall)).sort((a, b) => a.avgPnlPct - b.avgPnlPct)[0];
  const floor = rule.spot_edge_floor_points ?? null;
  if (dist) {
    const [lo, hi] = bucketBounds(dist.bucket);
    // Only shallow buckets can be avoided by a deeper floor.
    if (hi !== null && floor !== null && floor < hi && floor >= lo) {
      return {
        setting: "spot_edge_floor_points",
        current: `${floor}%`,
        suggested: `${hi}%`,
        why: `Entries ${dist.bucket} from the mean underperform: ${evidence(dist)}.`,
        expectedEffect: `Skips entries closer than ${hi}% to the mean; fewer trades.`,
      };
    }
  }
  const rsiB = [...w.byRsi].filter((b) => underperforms(b, overall)).sort((a, b) => a.avgPnlPct - b.avgPnlPct)[0];
  const buyBelow = rule.rsi_buy_below ?? null;
  if (rsiB && buyBelow !== null && buyBelow > 0) {
    const [lo, hi] = bucketBounds(rsiB.bucket);
    if (hi !== null && buyBelow > lo && buyBelow <= hi) {
      return {
        setting: "rsi_buy_below",
        current: String(buyBelow),
        suggested: String(lo),
        why: `RSI entries at ${rsiB.bucket} underperform: ${evidence(rsiB)}.`,
        expectedEffect: `RSI opens a buy only at ${lo} or lower; fewer RSI entries.`,
      };
    }
  }
  return null;
}

/** The entry snapshot for a Re-entry / User data spot buy, from what the desk already read. */
export function spotEntryFeatures(args: {
  readonly price: number;
  readonly mean: number;
  readonly entry: { readonly kind: "dip" | "breakout"; readonly points: number };
  readonly trigger: string;
  readonly rsi: number | null;
  readonly spreadBps: number | null;
  readonly volume24hUsd: number | null;
  readonly depthUsd: number | null;
  readonly feeRate: number;
  readonly stakeUsd: number;
  readonly stop: number | null;
  readonly target: number | null;
  readonly settings: { readonly intervalMinutes: number; readonly meanBars: number; readonly rsiPeriod: number };
  readonly rule: Readonly<Record<string, unknown>>;
}): EntryFeatures {
  const r = args.rule;
  const pick = (k: string) => {
    const v = r[k];
    return typeof v === "number" || typeof v === "string" || typeof v === "boolean" ? v : null;
  };
  return {
    price: args.price,
    mean: args.mean,
    distance_pct: Math.round(args.entry.points * 1000) / 1000,
    entry_side: args.entry.kind,
    trigger: args.trigger,
    rsi: args.rsi,
    rsi_period: args.settings.rsiPeriod,
    ema_fast: null,
    ema_slow: null,
    vwap: null,
    spread_bps: args.spreadBps,
    volume24h_usd: args.volume24hUsd,
    depth_usd: args.depthUsd,
    fee_rate: args.feeRate,
    stake_usd: args.stakeUsd,
    stop: args.stop,
    target: args.target,
    candle_interval_minutes: args.settings.intervalMinutes,
    mean_lookback_hours: Math.round((args.settings.meanBars * args.settings.intervalMinutes) / 60),
    thresholds: Object.fromEntries(
      [
        "spot_edge_floor_points", "spot_entry", "entry_logic", "rsi_buy_below", "rsi_sell_above", "max_stake_usd", "daily_cap_usd",
        "max_open_positions", "slippage_bps", "max_spread_bps", "min_volume24h_usd", "min_liquidity_usd", "stop_loss_pct",
        "take_profit_pct", "trailing_stop_pct", "max_hold_hours", "min_profit_pct", "force_exit_at_max_hold",
      ].map((k) => [k, pick(k)]),
    ),
  };
}

/** A generic snapshot for strategies whose evaluator reads different indicators (Pullback, Short, Kalshi Perps). */
export function genericEntryFeatures(f: Partial<EntryFeatures> & { readonly fee_rate: number }): EntryFeatures {
  return {
    price: f.price ?? null,
    mean: f.mean ?? null,
    distance_pct: f.distance_pct ?? null,
    entry_side: f.entry_side ?? null,
    trigger: f.trigger ?? null,
    rsi: f.rsi ?? null,
    rsi_period: f.rsi_period ?? null,
    ema_fast: f.ema_fast ?? null,
    ema_slow: f.ema_slow ?? null,
    vwap: f.vwap ?? null,
    spread_bps: f.spread_bps ?? null,
    volume24h_usd: f.volume24h_usd ?? null,
    depth_usd: f.depth_usd ?? null,
    fee_rate: f.fee_rate,
    stake_usd: f.stake_usd ?? null,
    stop: f.stop ?? null,
    target: f.target ?? null,
    candle_interval_minutes: f.candle_interval_minutes ?? null,
    mean_lookback_hours: f.mean_lookback_hours ?? null,
    thresholds: f.thresholds ?? {},
  };
}
