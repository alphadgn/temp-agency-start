import type { TradingCategoryId } from "./category-rules";

/**
 * Category health: a short status per strategy, from numbers only. Pure.
 *
 * Failing when any of: a required stop (stop-loss AND trailing stop) is
 * missing on a rule, an open position is unprotected, the price data is older
 * than 6 hours (or missing), 5 or more venue errors in 24 hours, or the Monte
 * Carlo chance of losing 8.5% or more of the holder's entire account value
 * is 8.5% or more (only when the account value is known, with at least 10
 * closed trades).
 * Watch when any of: 1 or more venue errors in 24 hours, data older than 90
 * minutes, or a negative 30-day realised result over at least 5 closed trades.
 * Healthy otherwise. Fewer than 10 closed trades or an unknown account value:
 * the loss chance is not computed and the report says so; that alone never
 * fails a strategy.
 */

export type HealthStatus = "healthy" | "watch" | "failing";

export interface HealthInput {
  readonly category: TradingCategoryId;
  readonly stopRequired: boolean;
  readonly rulesTotal: number;
  readonly rulesWithStop: number;
  readonly openPositions: number;
  readonly openUnprotected: number;
  /** Closed trades in the last 30 days. */
  readonly closed30: number;
  readonly realised30Usd: number;
  readonly wins30: number;
  /** Account value the loss chance is measured against, USD; null = not known. */
  readonly accountUsd: number | null;
  /** Monte Carlo chance of losing at least 8.5% of the account value within 90 days; null when not computed. */
  readonly mcAccountLoss: number | null;
  readonly mcSample: number;
  /** Minutes since the newest price bar this strategy reads; null when there is none. */
  readonly dataAgeMinutes: number | null;
  /** Whether this strategy reads stored price bars at all. */
  readonly needsData: boolean;
  readonly venueErrors24h: number;
}

export interface HealthReport {
  readonly status: HealthStatus;
  readonly reasons: readonly string[];
}

export const HEALTH_LIMITS = {
  failDataMinutes: 360,
  watchDataMinutes: 90,
  failVenueErrors: 5,
  watchVenueErrors: 1,
  /** Loss size, as a share of the entire account value. */
  accountLossShare: 0.085,
  /** Chance of that loss at or above which a strategy fails. */
  failAccountLossChance: 0.085,
  minMcTrades: 10,
  minResultTrades: 5,
} as const;

const pct = (x: number) => `${(Math.round(x * 1000) / 10).toString()}%`;

export function assessHealth(h: HealthInput): HealthReport {
  const fail: string[] = [];
  const watch: string[] = [];
  const L = HEALTH_LIMITS;
  if (h.stopRequired && h.rulesWithStop < h.rulesTotal) fail.push(`${h.rulesTotal - h.rulesWithStop} of ${h.rulesTotal} rules lack a stop-loss and trailing stop`);
  if (h.openUnprotected > 0) fail.push(`${h.openUnprotected} open position(s) without a venue stop`);
  if (h.needsData) {
    if (h.dataAgeMinutes === null) fail.push("no stored price data");
    else if (h.dataAgeMinutes > L.failDataMinutes) fail.push(`price data ${Math.round(h.dataAgeMinutes)} min old`);
    else if (h.dataAgeMinutes > L.watchDataMinutes) watch.push(`price data ${Math.round(h.dataAgeMinutes)} min old`);
  }
  if (h.venueErrors24h >= L.failVenueErrors) fail.push(`${h.venueErrors24h} venue errors in 24h`);
  else if (h.venueErrors24h >= L.watchVenueErrors) watch.push(`${h.venueErrors24h} venue error(s) in 24h`);
  if (h.mcAccountLoss !== null && h.accountUsd !== null && h.mcAccountLoss >= L.failAccountLossChance) {
    fail.push(`${pct(h.mcAccountLoss)} chance of losing ${pct(L.accountLossShare)}+ of the account ($${(h.accountUsd * L.accountLossShare).toFixed(2)} of $${h.accountUsd.toFixed(2)}), ${h.mcSample} trades`);
  }
  if (h.closed30 >= L.minResultTrades && h.realised30Usd < 0) watch.push(`30-day realised ${h.realised30Usd.toFixed(2)} USD over ${h.closed30} trades`);
  const status: HealthStatus = fail.length > 0 ? "failing" : watch.length > 0 ? "watch" : "healthy";
  const reasons = [...fail, ...watch];
  if (h.accountUsd === null) reasons.push("account loss chance not computed: account value unknown");
  else if (h.mcAccountLoss === null) reasons.push(`account loss chance not computed: ${h.mcSample} closed trade(s), needs ${L.minMcTrades}`);
  return { status, reasons };
}
