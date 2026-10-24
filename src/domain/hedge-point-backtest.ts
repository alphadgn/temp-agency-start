import type { Regime } from "./dealer-gamma";
import { atrWilderSeries, flowImbalance, relativeVolume, MINUTE_MS, type FlowBar } from "./order-flow";
import {
  INITIAL_MACHINE,
  afterClose,
  buildExitPlan,
  decideHedgeExit,
  flowLevelIndex,
  planHedgeEntry,
  shortsPermitted,
  sizeHedge,
  stepBar,
  type HedgeMachine,
  type HedgeParams,
  type Level,
} from "./hedge-point";

/**
 * BACKTEST of The Hedge Point over stored 1-minute trade-flow bars. Pure.
 * A simulation, never a trading record, and never a claim of profitability.
 * Order-Flow-Only runs over the Kraken aggressor data we stored. Full mode
 * runs only where a point-in-time dealer-gamma snapshot we stored exists for
 * the bar; it is never reconstructed.
 */

export interface HedgeSimTrade {
  readonly pair: string;
  readonly side: "long" | "short";
  readonly kind: "reversal" | "breakout";
  readonly openedAt: number;
  readonly closedAt: number;
  readonly entry: number;
  readonly exit: number;
  readonly pnlUsd: number;
  readonly r: number;
  readonly reason: string;
  readonly ambiguous: boolean;
}

export interface HedgeBacktestSummary {
  readonly mode: "flow" | "full";
  readonly trades: number;
  readonly wins: number;
  readonly winRate: number | null;
  readonly expectancyUsd: number | null;
  readonly expectancyR: number | null;
  readonly profitFactor: number | null;
  readonly netPnlUsd: number;
  readonly maxDrawdownUsd: number;
  readonly exposurePct: number | null;
  readonly setupsArmed: number;
  readonly rejected: Readonly<Record<string, number>>;
  readonly bars: number;
  readonly flatBars: number;
  readonly barsWithoutGamma: number;
  readonly fromMs: number | null;
  readonly toMs: number | null;
  readonly equity: readonly { t: number; usd: number }[];
  readonly byPair: Readonly<Record<string, { trades: number; netPnlUsd: number }>>;
  readonly reasons: Readonly<Record<string, number>>;
  readonly ambiguousCandles: number;
  readonly assumptions: readonly string[];
}

export interface GammaPoint {
  readonly regime: Regime;
  readonly levels: readonly Level[];
}

export const BACKTEST_EQUITY_USD = 10_000;

function rejectKey(reason: string): string {
  if (reason.startsWith("target/risk")) return "target/risk too low";
  if (reason.startsWith("opposing level")) return "opposing level before target";
  if (reason.includes("not chasing")) return "price ran (not chasing)";
  if (reason.includes("through the stop")) return "price through the stop";
  if (reason.includes("below the venue minimum")) return "size below minimum";
  return reason.split(":")[0] ?? reason;
}

export function simulateHedge(args: {
  readonly pair: string;
  readonly bars: readonly FlowBar[];
  readonly params: HedgeParams;
  readonly feeRate: number;
  readonly equityUsd?: number;
  /** Full mode: the stored snapshot in force at a bar's time, or null. */
  readonly gammaAt?: (t: number) => GammaPoint | null;
}): { trades: HedgeSimTrade[]; rejected: Record<string, number>; armed: number; exposureBars: number; evaluatedBars: number; barsWithoutGamma: number; ambiguous: number } {
  const p = args.params;
  const equity = args.equityUsd ?? BACKTEST_EQUITY_USD;
  const bars = args.bars;
  const atrs = atrWilderSeries(bars, p.atr_period);
  const levelsAt = flowLevelIndex(bars, p.flow_level_lookback);
  const shorts = shortsPermitted(p, "paper");
  const slip = p.slippage_bps / 10_000;
  const trades: HedgeSimTrade[] = [];
  const rejected: Record<string, number> = {};
  let armed = 0;
  let exposureBars = 0;
  let evaluatedBars = 0;
  let barsWithoutGamma = 0;
  let ambiguous = 0;
  let m: HedgeMachine = INITIAL_MACHINE;
  type Open = { side: "long" | "short"; kind: "reversal" | "breakout"; entry: number; stop: number; target: number; qty: number; remaining: number; openedAt: number; trims: number; realised: number; riskUsd: number; plan: ReturnType<typeof buildExitPlan>; lastHigh: number | null; ambiguous: boolean };
  let pos: Open | null = null;

  const close = (o: Open, price: number, t: number, reason: string, amb: boolean) => {
    const px = o.side === "long" ? price * (1 - slip) : price * (1 + slip);
    const pnl = o.realised + (o.side === "long" ? (px - o.entry) * o.remaining : (o.entry - px) * o.remaining) - args.feeRate * px * o.remaining;
    trades.push({ pair: args.pair, side: o.side, kind: o.kind, openedAt: o.openedAt, closedAt: t, entry: o.entry, exit: px, pnlUsd: pnl, r: o.riskUsd > 0 ? pnl / o.riskUsd : 0, reason, ambiguous: amb || o.ambiguous });
    if (amb) ambiguous += 1;
  };

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i]!;
    if (pos) {
      exposureBars += 1;
      const a = decideHedgeExit({
        plan: pos.plan,
        position: { openedQty: pos.qty, remainingQty: pos.remaining, entry: pos.entry, stop: pos.stop, target: pos.target, lastBreakoutHigh: pos.lastHigh, trimsDone: pos.trims, openedAt: pos.openedAt },
        candles: [bar],
        now: bar.t + MINUTE_MS,
        orderMin: 0,
      });
      if (a.kind === "sell_all") {
        close(pos, a.price ?? bar.c, bar.t + MINUTE_MS, a.reason, a.detail.includes("ambiguous"));
        pos = null;
        m = afterClose(m, bar.t + MINUTE_MS, p);
      } else if (a.kind === "trim") {
        const px = (a.price ?? bar.c) * (pos.side === "long" ? 1 - slip : 1 + slip);
        pos.realised += (pos.side === "long" ? (px - pos.entry) * a.qty : (pos.entry - px) * a.qty) - args.feeRate * px * a.qty;
        pos.remaining -= a.qty;
        pos.trims += 1;
        pos.stop = a.newStop;
      } else if (a.kind === "raise_stop") {
        pos.stop = a.newStop;
      }
    }
    if (i < p.min_bars) continue;
    evaluatedBars += 1;
    let regime: Regime | "flow" = "flow";
    let levels: readonly Level[];
    const blockers: string[] = [];
    if (p.variant === "full") {
      const g = args.gammaAt ? args.gammaAt(bar.t) : null;
      if (!g) {
        barsWithoutGamma += 1;
        blockers.push("no point-in-time options snapshot");
        regime = "unknown";
        levels = [];
      } else {
        regime = g.regime;
        levels = g.levels;
      }
    } else {
      levels = levelsAt(i);
    }
    const before = m;
    const step = stepBar(m, {
      bar,
      prevClose: bars[i - 1]?.c ?? null,
      atr: atrs[i] ?? null,
      f: flowImbalance(bar),
      rv: relativeVolume(bars.slice(Math.max(0, i - p.rv_lookback), i + 1), p.rv_lookback),
      levels,
      regime,
      blockers,
      positionOpen: pos !== null,
    }, p, shorts);
    m = step.machine;
    if (m.state === "armed" && before.state !== "armed") armed += 1;
    if (!step.signal || pos) continue;
    if (step.signal && before.state !== "armed") armed += 1;
    const next = bars[i + 1];
    if (!next) break;
    const plan = planHedgeEntry({ signal: step.signal, quote: { bid: next.o, ask: next.o, ageMs: 0 }, params: p, levels });
    if (!plan.ok) {
      const k = rejectKey(plan.reason);
      rejected[k] = (rejected[k] ?? 0) + 1;
      m = { ...m, state: "cancelled", reason: plan.reason };
      continue;
    }
    const fill = step.signal.side === "long" ? plan.entry * (1 + slip) : plan.entry * (1 - slip);
    const size = sizeHedge({
      equityUsd: equity, riskPct: p.risk_per_trade_pct, entry: fill, stop: plan.stop, feeRate: args.feeRate, slippageBps: p.slippage_bps,
      lotDecimals: 8, orderMin: 0, freeCashUsd: null, maxStakeUsd: Number.MAX_SAFE_INTEGER, dailyCapLeftUsd: Number.MAX_SAFE_INTEGER, riskBudgetLeftUsd: null,
    });
    if (!size.ok) {
      rejected["size below minimum"] = (rejected["size below minimum"] ?? 0) + 1;
      m = { ...m, state: "cancelled", reason: size.reason ?? "size" };
      continue;
    }
    const exitPlan = { ...buildExitPlan({ params: p, signal: step.signal, plan, levels, feeRate: args.feeRate, lotDecimals: 8 }), revalidation: "ok" as const };
    pos = {
      side: step.signal.side, kind: step.signal.kind, entry: fill, stop: plan.stop, target: plan.target, qty: size.qty, remaining: size.qty,
      openedAt: next.t, trims: 0, realised: -args.feeRate * fill * size.qty, riskUsd: size.riskUsd, plan: exitPlan, lastHigh: null, ambiguous: false,
    };
    m = { ...m, state: "open" };
  }
  if (pos) {
    const last = bars.at(-1)!;
    close(pos, last.c, last.t + MINUTE_MS, "end", false);
  }
  return { trades, rejected, armed, exposureBars, evaluatedBars, barsWithoutGamma, ambiguous };
}

export function summarizeHedge(args: {
  readonly mode: "flow" | "full";
  /** Each run gives its bars, or (for stored monthly chunks) their counts. */
  readonly runs: readonly { pair: string; bars?: readonly FlowBar[]; counts?: { bars: number; flat: number; from: number | null; to: number | null }; result: ReturnType<typeof simulateHedge> }[];
  readonly assumptions: readonly string[];
}): HedgeBacktestSummary {
  const trades = args.runs.flatMap((r) => r.result.trades).sort((a, b) => a.closedAt - b.closedAt);
  let eq = 0, peak = 0, maxDd = 0, grossWin = 0, grossLoss = 0, rSum = 0;
  const equity: { t: number; usd: number }[] = [];
  const byPair: Record<string, { trades: number; netPnlUsd: number }> = {};
  const reasons: Record<string, number> = {};
  for (const t of trades) {
    eq += t.pnlUsd;
    peak = Math.max(peak, eq);
    maxDd = Math.max(maxDd, peak - eq);
    equity.push({ t: t.closedAt, usd: Math.round(eq * 100) / 100 });
    if (t.pnlUsd > 0) grossWin += t.pnlUsd; else grossLoss += -t.pnlUsd;
    rSum += t.r;
    const bp = (byPair[t.pair] ??= { trades: 0, netPnlUsd: 0 });
    bp.trades += 1;
    bp.netPnlUsd = Math.round((bp.netPnlUsd + t.pnlUsd) * 100) / 100;
    reasons[t.reason] = (reasons[t.reason] ?? 0) + 1;
  }
  const rejected: Record<string, number> = {};
  let armed = 0, exposure = 0, evaluated = 0, noGamma = 0, ambiguous = 0, bars = 0, flat = 0;
  let from: number | null = null, to: number | null = null;
  for (const r of args.runs) {
    for (const [k, v] of Object.entries(r.result.rejected)) rejected[k] = (rejected[k] ?? 0) + v;
    armed += r.result.armed;
    exposure += r.result.exposureBars;
    evaluated += r.result.evaluatedBars;
    noGamma += r.result.barsWithoutGamma;
    ambiguous += r.result.ambiguous;
    const c = r.counts ?? {
      bars: r.bars?.length ?? 0,
      flat: (r.bars ?? []).filter((b) => (b.trades ?? 0) === 0).length,
      from: r.bars?.[0]?.t ?? null,
      to: r.bars?.at(-1)?.t ?? null,
    };
    bars += c.bars;
    flat += c.flat;
    if (c.from !== null) from = from === null ? c.from : Math.min(from, c.from);
    if (c.to !== null) to = to === null ? c.to : Math.max(to, c.to);
  }
  const wins = trades.filter((t) => t.pnlUsd > 0).length;
  const n = trades.length;
  return {
    mode: args.mode,
    trades: n,
    wins,
    winRate: n === 0 ? null : wins / n,
    expectancyUsd: n === 0 ? null : Math.round((eq / n) * 100) / 100,
    expectancyR: n === 0 ? null : Math.round((rSum / n) * 1000) / 1000,
    profitFactor: grossLoss > 0 ? Math.round((grossWin / grossLoss) * 100) / 100 : null,
    netPnlUsd: Math.round(eq * 100) / 100,
    maxDrawdownUsd: Math.round(maxDd * 100) / 100,
    exposurePct: evaluated === 0 ? null : Math.round((exposure / bars) * 10_000) / 100,
    setupsArmed: armed,
    rejected,
    bars,
    flatBars: flat,
    barsWithoutGamma: noGamma,
    fromMs: from,
    toMs: to,
    equity,
    byPair,
    reasons,
    ambiguousCandles: ambiguous,
    assumptions: args.assumptions,
  };
}
