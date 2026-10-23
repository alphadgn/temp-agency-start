/**
 * Capacity-based risk: how many positions may be open is decided by the
 * account, not a fixed count. Pure: no I/O.
 *
 * A new trade is allowed only if free cash covers it at the effective stake,
 * and the worst-case losses of every open position plus this one would keep
 * equity at or above the holder's minimum account balance. This replaces the
 * hidden fixed 4% drawdown ceiling for owner-run trades. A fixed
 * max_open_positions stays available as an optional extra limit.
 */

export const DEFAULT_FLOOR_MIN_USD = 10;
export const DEFAULT_FLOOR_EQUITY_SHARE = 0.3;

/** The minimum account balance: the holder's number, or $10 / 30% of equity, whichever is higher. Never below $0. */
export function floorUsdOf(setting: number | null | undefined, equityUsd: number): number {
  if (setting !== null && setting !== undefined && Number.isFinite(setting)) return Math.max(0, setting);
  return Math.max(DEFAULT_FLOOR_MIN_USD, DEFAULT_FLOOR_EQUITY_SHARE * Math.max(0, equityUsd));
}

/**
 * The most one position can lose, USD. Spot: the stop distance times the size
 * plus the fee on both sides, or the whole cost plus the entry fee with no
 * stop; never more than it cost plus fees (spot cannot go negative).
 * Leveraged perps: the worse of the stop loss and the distance to
 * liquidation (a gap can skip the stop), plus fees.
 */
export function worstCaseUsd(args: {
  readonly qty: number;
  readonly entry: number;
  /** 0 or null = no stop. For a short, above the entry. */
  readonly stop: number | null;
  readonly feeRate: number;
  readonly side?: "long" | "short";
  /** Perps only. */
  readonly liquidation?: number | null;
}): number {
  const { qty, entry, feeRate } = args;
  if (!(qty > 0) || !(entry > 0)) return 0;
  const side = args.side ?? "long";
  const notional = qty * entry;
  const hasStop = args.stop !== null && args.stop > 0;
  let lossToStop: number;
  if (!hasStop) lossToStop = side === "long" ? notional : Number.POSITIVE_INFINITY;
  else lossToStop = side === "long" ? Math.max(0, qty * (entry - args.stop!)) : Math.max(0, qty * (args.stop! - entry));
  const exitPx = hasStop ? args.stop! : side === "long" ? 0 : entry;
  let loss = lossToStop + feeRate * (notional + qty * exitPx);
  if (args.liquidation !== undefined && args.liquidation !== null && args.liquidation > 0) {
    const toLiq = qty * Math.abs(entry - args.liquidation) + feeRate * (notional + qty * args.liquidation);
    loss = Math.max(Number.isFinite(loss) ? loss : 0, toLiq);
  } else if (side === "long") {
    loss = Math.min(loss, notional * (1 + feeRate));
  }
  return Math.round(loss * 100) / 100;
}

export interface RiskBudgetFacts {
  /** Cash plus priced holdings at the venue, USD. null = not read: the check fails closed. */
  readonly equityUsd: number | null;
  readonly freeCashUsd: number | null;
  /** The holder's setting, or null for the default. */
  readonly floorSettingUsd: number | null;
  /** Sum of worst cases of everything already open or resting, USD. */
  readonly openWorstUsd: number;
}

export interface RiskBudgetResult {
  readonly ok: boolean;
  readonly cashOk: boolean;
  readonly usedUsd: number;
  readonly budgetUsd: number;
  readonly floorUsd: number | null;
  readonly text: string;
}

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function riskBudgetCheck(f: RiskBudgetFacts, trade: { readonly costUsd: number; readonly worstUsd: number }): RiskBudgetResult {
  if (f.equityUsd === null || !Number.isFinite(f.equityUsd)) {
    return { ok: false, cashOk: false, usedUsd: f.openWorstUsd + trade.worstUsd, budgetUsd: 0, floorUsd: null, text: "risk budget: account equity unknown ✗" };
  }
  const floor = floorUsdOf(f.floorSettingUsd, f.equityUsd);
  const budget = Math.max(0, f.equityUsd - floor);
  const used = Math.round((f.openWorstUsd + trade.worstUsd) * 100) / 100;
  const cashOk = f.freeCashUsd !== null && f.freeCashUsd + 1e-9 >= trade.costUsd;
  const budgetOk = used <= budget + 1e-9;
  const head = `risk budget: ${usd(used)} used of ${usd(budget)} (equity ${usd(f.equityUsd)} − floor ${usd(floor)})`;
  const cash = cashOk ? "" : `; free cash ${f.freeCashUsd === null ? "unknown" : usd(f.freeCashUsd)} < stake ${usd(trade.costUsd)}`;
  return { ok: cashOk && budgetOk, cashOk, usedUsd: used, budgetUsd: budget, floorUsd: floor, text: `${head}${cash} ${cashOk && budgetOk ? "✓" : "✗"}` };
}

/** The largest stake whose worst case still fits what is left of the budget. stopPct null = no stop (whole cost at risk). */
export function stakeThatFitsBudgetUsd(args: { readonly leftUsd: number; readonly stopPct: number | null; readonly feeRate: number }): number {
  const lossPerDollar = args.stopPct === null ? 1 + args.feeRate : Math.min(1 + args.feeRate, args.stopPct / 100 + 2 * args.feeRate);
  return Math.max(0, Math.floor((args.leftUsd / lossPerDollar) * 100) / 100);
}
