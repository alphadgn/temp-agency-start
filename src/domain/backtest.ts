import { MAX_PLAUSIBLE_SPOT_POINTS, MEAN_BARS } from "@/domain/kraken";

/**
 * Replay of the spot model over candles that already happened. It is not a
 * trading record: there is no order book in a candle, so every entry and exit
 * is taken at the close of the bar and the result is an estimate of how the
 * rules would have behaved, not a claim about money that changed hands.
 */

export interface BacktestSettings {
  /** Points of edge demanded before the model acts. */
  readonly edgeFloorPoints: number;
  /** Charged on the way in and on the way out. */
  readonly feeRate: number;
  /** Cash committed to one position. */
  readonly stakeUsd: number;
  /** A position that has not reverted by this many bars is closed anyway. */
  readonly maxBars: number;
}

export interface BacktestTrade {
  readonly barIndex: number;
  readonly entry: number;
  readonly exit: number;
  readonly bars: number;
  readonly edgePoints: number;
  readonly pnlUsd: number;
  readonly reason: "reverted" | "held to the limit";
}

export interface BacktestResult {
  readonly pair: string;
  readonly barsTested: number;
  readonly trades: readonly BacktestTrade[];
  readonly wins: number;
  readonly losses: number;
  readonly hitRate: number | null;
  readonly netPnlUsd: number;
  readonly feesUsd: number;
  readonly bestUsd: number | null;
  readonly worstUsd: number | null;
  readonly maxDrawdownUsd: number;
  readonly avgHoldBars: number | null;
  readonly standAsides: number;
}

function mean(xs: readonly number[]): number {
  return xs.reduce((s, x) => s + x, 0) / xs.length;
}

function sigmaPerBar(window: readonly number[]): number | null {
  if (window.length < 3) return null;
  const rets: number[] = [];
  for (let i = 1; i < window.length; i++) {
    const a = window[i - 1] ?? 0;
    const b = window[i] ?? 0;
    if (!(a > 0) || !(b > 0)) return null;
    rets.push(Math.log(b / a));
  }
  const m = mean(rets);
  const v = rets.reduce((s, r) => s + (r - m) ** 2, 0) / (rets.length - 1);
  const sd = Math.sqrt(v);
  return sd > 0 ? sd : null;
}

/**
 * The same test the live desk applies, bar by bar: the mean of the last
 * MEAN_BARS closes is fair value, the close is what it costs, and a gap
 * smaller than one bar's own movement is noise rather than an opportunity.
 */
export function backtestSpot(
  pair: string,
  closes: readonly number[],
  settings: BacktestSettings,
): BacktestResult {
  const trades: BacktestTrade[] = [];
  let standAsides = 0;
  let open: { index: number; entry: number; target: number; edgePoints: number } | null = null;

  for (let i = MEAN_BARS; i < closes.length; i++) {
    const price = closes[i] ?? 0;
    if (!(price > 0)) continue;

    if (open) {
      const heldBars = i - open.index;
      const hit = price >= open.target;
      if (hit || heldBars >= settings.maxBars) {
        const units = settings.stakeUsd / open.entry;
        const gross = units * (price - open.entry);
        const fees = settings.feeRate * (settings.stakeUsd + units * price);
        trades.push({
          barIndex: open.index,
          entry: open.entry,
          exit: price,
          bars: heldBars,
          edgePoints: open.edgePoints,
          pnlUsd: gross - fees,
          reason: hit ? "reverted" : "held to the limit",
        });
        open = null;
      }
      continue;
    }

    const window = closes.slice(i - MEAN_BARS, i);
    const fair = mean(window);
    const edgePoints = ((fair - price) / price) * 100;
    if (edgePoints < settings.edgeFloorPoints) {
      standAsides++;
      continue;
    }
    if (edgePoints > MAX_PLAUSIBLE_SPOT_POINTS) {
      standAsides++;
      continue;
    }
    const perBar = sigmaPerBar(window);
    if (perBar !== null && edgePoints / 100 < perBar) {
      standAsides++;
      continue;
    }
    open = { index: i, entry: price, target: fair, edgePoints };
  }

  const wins = trades.filter((t) => t.pnlUsd > 0).length;
  const losses = trades.filter((t) => t.pnlUsd <= 0).length;
  const netPnlUsd = trades.reduce((s, t) => s + t.pnlUsd, 0);
  const feesUsd = trades.reduce(
    (s, t) => s + settings.feeRate * (settings.stakeUsd + (settings.stakeUsd / t.entry) * t.exit),
    0,
  );

  let equity = 0;
  let peak = 0;
  let maxDrawdownUsd = 0;
  for (const t of trades) {
    equity += t.pnlUsd;
    peak = Math.max(peak, equity);
    maxDrawdownUsd = Math.max(maxDrawdownUsd, peak - equity);
  }

  return {
    pair,
    barsTested: Math.max(0, closes.length - MEAN_BARS),
    trades,
    wins,
    losses,
    hitRate: trades.length === 0 ? null : wins / trades.length,
    netPnlUsd,
    feesUsd,
    bestUsd: trades.length === 0 ? null : Math.max(...trades.map((t) => t.pnlUsd)),
    worstUsd: trades.length === 0 ? null : Math.min(...trades.map((t) => t.pnlUsd)),
    maxDrawdownUsd,
    avgHoldBars:
      trades.length === 0 ? null : trades.reduce((s, t) => s + t.bars, 0) / trades.length,
    standAsides,
  };
}
