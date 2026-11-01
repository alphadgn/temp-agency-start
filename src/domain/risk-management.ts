import { z } from "zod";

import { floorUsdOf } from "./risk-budget";

/**
 * RISK MANAGEMENT: what the holder's current strategy settings risk, in
 * dollars, recalculated from the settings and today's market facts. Pure: no
 * I/O. The page computes it live while the holder edits; the server re-checks
 * every saved value through the strategy's one save path.
 *
 * Conventions (same as the desk): a stop % is a percent of the trade amount
 * (for unleveraged spot that is also the price move from the fill); fees are
 * the holder's Kraken rates per side; slippage is applied at the stop exit.
 */

/** The account-loss limit: losing 8.5% of the account is the line category health measures. */
export const ACCOUNT_LOSS_LIMIT_SHARE = 0.085;

export interface RiskSettings {
  readonly stakeUsd: number;
  readonly stopLossPct: number | null;
  readonly trailingStopPct: number | null;
  readonly trailMode: "pct" | "atr";
  readonly trailAtrMult: number | null;
  readonly trailStartAfterR: boolean;
  readonly takeProfitPct: number | null;
  readonly slippageBps: number;
  readonly maxOpenPositions: number | null;
  readonly dailyCapUsd: number;
  readonly minAccountBalanceUsd: number | null;
  /** Post-only limit entry: the entry fee is the maker rate. */
  readonly entryMaker: boolean;
}

export interface RiskAssetFacts {
  readonly asset: string;
  /** Today's ask, USD; null = not read. */
  readonly priceUsd: number | null;
  /** ATR(14) on the strategy's signal timeframe, in price USD; null = not read. */
  readonly atrUsd: number | null;
  /** Kraken's minimum order in USD at today's ask, fee buffer included; null = not read. */
  readonly minOrderUsd: number | null;
}

export interface RiskFacts {
  /** Account equity at the venue, USD; null = not read (every account % shows unknown). */
  readonly equityUsd: number | null;
  /** Per side, fractions. */
  readonly takerRate: number;
  readonly makerRate: number | null;
  readonly feeSource: "kraken_tier" | "published_estimate";
  readonly assets: readonly RiskAssetFacts[];
}

export interface RiskAssetRow {
  readonly asset: string;
  readonly priceUsd: number | null;
  readonly qty: number | null;
  readonly atrUsd: number | null;
  /** ATR trailing distance as % of price (ATR mode only). */
  readonly trailPct: number | null;
  /** Trailing distance in $ on one trade. */
  readonly trailUsd: number | null;
  /** The price at which +1R is reached for a buy at today's price. */
  readonly oneRPriceUsd: number | null;
  readonly minOrderUsd: number | null;
  /** null = minimum not read. */
  readonly clearsMinimum: boolean | null;
}

export interface RiskReport {
  readonly stakeUsd: number;
  readonly assets: readonly RiskAssetRow[];
  /** The stop that bounds the worst case at entry (stationary stop, else the % trailing stop). */
  readonly governingStopPct: number | null;
  readonly stopUsd: number | null;
  readonly trailing: { readonly mode: "pct" | "atr"; readonly pct: number | null; readonly usd: number | null; readonly startsAfterR: boolean; readonly oneRUsd: number | null };
  readonly takeProfit: { readonly pct: number | null; readonly grossUsd: number | null; readonly netUsd: number | null };
  readonly entryRate: number;
  readonly exitRate: number;
  readonly feesRoundTripUsd: number;
  readonly worstLossUsd: number;
  readonly worstLossShareOfAccount: number | null;
  readonly rewardRisk: number | null;
  readonly maxOpen: number | null;
  readonly maxOpenSource: "setting" | "risk_budget" | "unknown";
  readonly totalAtRiskUsd: number | null;
  readonly totalCapitalUsd: number | null;
  readonly dailyCapUsd: number;
  readonly tradesPerDay: number;
  readonly floorUsd: number | null;
  readonly floorIsDefault: boolean;
  readonly accountLossLimitUsd: number | null;
  readonly withinAccountLossLimit: boolean | null;
  readonly lossesToFloor: number | null;
  readonly lossesToLimit: number | null;
  /** Reasons the settings cannot be saved (venue minimums, mandatory stops, caps). */
  readonly problems: readonly string[];
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10_000) / 10_000;
const pos = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v) && v > 0;

/** The most one trade can lose, $: stop distance, slippage at the exit and fees on both sides; never more than it cost plus the entry fee. */
export function worstLossPerTradeUsd(args: { readonly stakeUsd: number; readonly stopPct: number | null; readonly slippageBps: number; readonly entryRate: number; readonly exitRate: number }): number {
  const { stakeUsd, entryRate, exitRate } = args;
  if (!(stakeUsd > 0)) return 0;
  const entryFee = stakeUsd * entryRate;
  const cap = stakeUsd + entryFee;
  if (!pos(args.stopPct)) return r2(cap);
  const s = Math.min(1, args.stopPct / 100);
  const slip = Math.max(0, args.slippageBps) / 10_000;
  const atStop = stakeUsd * (1 - s);
  const exitNotional = atStop * (1 - slip);
  const loss = stakeUsd * s + atStop * slip + entryFee + exitNotional * exitRate;
  return r2(Math.min(loss, cap));
}

/** How many losses of `lossUsd` in a row take `roomUsd` to zero (the last one reaches or passes it). */
export function lossesToReach(roomUsd: number, lossUsd: number): number {
  if (!(lossUsd > 0)) return Number.POSITIVE_INFINITY;
  if (roomUsd <= 0) return 0;
  return Math.ceil(roomUsd / lossUsd - 1e-9);
}

/** Mandatory stop rule for crypto spot: a stop-loss and a trailing stop (% or ATR), both above 0. */
export function stopRuleProblem(s: Pick<RiskSettings, "stopLossPct" | "trailingStopPct" | "trailMode" | "trailAtrMult">): string | null {
  const stopOk = pos(s.stopLossPct);
  const trailOk = s.trailMode === "atr" ? pos(s.trailAtrMult) : pos(s.trailingStopPct);
  if (stopOk && trailOk) return null;
  if (!stopOk && !trailOk) return "A stop-loss and a trailing stop are both required.";
  return stopOk ? "A trailing stop is required as well as the stop-loss." : "A stop-loss is required as well as the trailing stop.";
}

export function riskReport(s: RiskSettings, f: RiskFacts): RiskReport {
  const problems: string[] = [];
  const stake = s.stakeUsd;
  const entryRate = s.entryMaker && f.makerRate !== null ? f.makerRate : f.takerRate;
  const exitRate = f.takerRate;
  const governingStopPct = pos(s.stopLossPct) ? s.stopLossPct : s.trailMode === "pct" && pos(s.trailingStopPct) ? s.trailingStopPct : null;
  const worst = worstLossPerTradeUsd({ stakeUsd: stake, stopPct: governingStopPct, slippageBps: s.slippageBps, entryRate, exitRate });
  const oneRUsd = governingStopPct === null ? null : r2((stake * governingStopPct) / 100);

  const assets: RiskAssetRow[] = f.assets.map((a) => {
    const price = pos(a.priceUsd) ? a.priceUsd : null;
    const atr = pos(a.atrUsd) ? a.atrUsd : null;
    const trailPct = s.trailMode === "atr" && price !== null && atr !== null && pos(s.trailAtrMult) ? r2(((s.trailAtrMult * atr) / price) * 100) : s.trailMode === "pct" && pos(s.trailingStopPct) ? s.trailingStopPct : null;
    return {
      asset: a.asset,
      priceUsd: price,
      qty: price === null ? null : stake / price,
      atrUsd: atr,
      trailPct,
      trailUsd: trailPct === null ? null : r2((stake * trailPct) / 100),
      oneRPriceUsd: price === null || governingStopPct === null ? null : r2(price * (1 + governingStopPct / 100)),
      minOrderUsd: a.minOrderUsd,
      clearsMinimum: a.minOrderUsd === null ? null : stake + 1e-9 >= a.minOrderUsd,
    };
  });

  const trailPctFlat = s.trailMode === "pct" && pos(s.trailingStopPct) ? s.trailingStopPct : null;
  const trailing = {
    mode: s.trailMode,
    pct: trailPctFlat,
    usd: trailPctFlat === null ? null : r2((stake * trailPctFlat) / 100),
    startsAfterR: s.trailStartAfterR,
    oneRUsd,
  };

  const tpGross = pos(s.takeProfitPct) ? r2((stake * s.takeProfitPct) / 100) : null;
  const tpNet = pos(s.takeProfitPct) ? r2((stake * s.takeProfitPct) / 100 - stake * entryRate - stake * (1 + s.takeProfitPct / 100) * exitRate) : null;
  const feesRoundTripUsd = r2(stake * entryRate + stake * exitRate);

  const eq = f.equityUsd !== null && Number.isFinite(f.equityUsd) ? f.equityUsd : null;
  const floorUsd = eq === null ? (s.minAccountBalanceUsd ?? null) : r2(floorUsdOf(s.minAccountBalanceUsd, eq));
  const room = eq === null || floorUsd === null ? null : Math.max(0, eq - floorUsd);
  let maxOpen: number | null = null;
  let maxOpenSource: RiskReport["maxOpenSource"] = "unknown";
  if (s.maxOpenPositions !== null && s.maxOpenPositions > 0) {
    maxOpen = s.maxOpenPositions;
    maxOpenSource = "setting";
  } else if (room !== null && worst > 0) {
    maxOpen = Math.floor(room / worst + 1e-9);
    maxOpenSource = "risk_budget";
  }
  const totalAtRiskUsd = maxOpen === null ? null : r2(maxOpen * worst);
  const limit = eq === null ? null : r2(eq * ACCOUNT_LOSS_LIMIT_SHARE);

  if (!(stake > 0)) problems.push("The stake must be above $0.");
  if (stake > s.dailyCapUsd + 1e-9) problems.push(`$${stake} a trade is more than the $${s.dailyCapUsd} daily cap.`);
  const stopProblem = stopRuleProblem(s);
  if (stopProblem) problems.push(stopProblem);
  for (const a of assets) {
    if (a.clearsMinimum === false) problems.push(`${a.asset}: Kraken's minimum is $${a.minOrderUsd!.toFixed(2)} with the fee buffer; the $${stake} stake is below it.`);
    if (a.clearsMinimum === null) problems.push(`${a.asset}: Kraken's minimum could not be read, so the stake cannot be checked. Try again.`);
  }
  if (tpNet !== null && tpNet <= 0) problems.push(`The take-profit nets $${tpNet.toFixed(2)} after fees; raise it above the fees.`);

  return {
    stakeUsd: stake,
    assets,
    governingStopPct,
    stopUsd: oneRUsd,
    trailing,
    takeProfit: { pct: pos(s.takeProfitPct) ? s.takeProfitPct : null, grossUsd: tpGross, netUsd: tpNet },
    entryRate,
    exitRate,
    feesRoundTripUsd,
    worstLossUsd: worst,
    worstLossShareOfAccount: eq === null || eq <= 0 ? null : r4(worst / eq),
    rewardRisk: tpNet === null || !(worst > 0) ? null : r2(tpNet / worst),
    maxOpen,
    maxOpenSource,
    totalAtRiskUsd,
    totalCapitalUsd: maxOpen === null ? null : r2(maxOpen * stake),
    dailyCapUsd: s.dailyCapUsd,
    tradesPerDay: stake > 0 ? Math.floor(s.dailyCapUsd / stake + 1e-9) : 0,
    floorUsd,
    floorIsDefault: s.minAccountBalanceUsd === null,
    accountLossLimitUsd: limit,
    withinAccountLossLimit: limit === null || totalAtRiskUsd === null ? null : totalAtRiskUsd <= limit + 1e-9,
    lossesToFloor: room === null ? null : lossesToReach(room, worst),
    lossesToLimit: limit === null ? null : lossesToReach(limit, worst),
    problems,
  };
}

/** What the Risk management container may save (re-validated by the strategy's save path too). */
export const riskSaveInput = z.object({
  strategyId: z.string().uuid(),
  values: z.object({
    max_stake_usd: z.number().finite().positive().max(10_000),
    stop_loss_pct: z.number().finite().positive().max(50).nullable(),
    trailing_stop_pct: z.number().finite().positive().max(50).nullable(),
    trail_atr_mult: z.number().finite().positive().max(20).nullable(),
    take_profit_pct: z.number().finite().positive().max(1000).nullable(),
    daily_cap_usd: z.number().finite().positive().max(100_000),
    max_open_positions: z.number().int().min(1).max(1000).nullable(),
    min_account_balance_usd: z.number().finite().min(0).max(10_000_000).nullable(),
  }),
});


export type RiskSaveInput = z.infer<typeof riskSaveInput>;
