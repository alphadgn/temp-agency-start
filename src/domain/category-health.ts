import type { TradingCategoryId } from "./category-rules";

/**
 * Category health: a short status per strategy, from numbers only. Pure.
 *
 * Failing when any of: a required stop is missing on a rule, an open position
 * is unprotected, the price data is older than 6 hours (or missing), 5 or
 * more venue errors in 24 hours, or the Monte Carlo 30-day loss probability
 * is 70% or more (with at least 10 closed trades).
 * Watch when any of: 1 or more venue errors in 24 hours, data older than 90
 * minutes, Monte Carlo 30-day loss probability 50% or more, or a negative
 * 30-day realised result over at least 5 closed trades.
 * Healthy otherwise. Fewer than 10 closed trades: Monte Carlo is not run and
 * the report says so; that alone never fails a strategy.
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
  /** Monte Carlo probability of a loss over the next 30 days, or null when fewer than 10 closed trades. */
  readonly mcLoss30: number | null;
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
  failMcLoss: 0.7,
  watchMcLoss: 0.5,
  minMcTrades: 10,
  minResultTrades: 5,
} as const;

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function assessHealth(h: HealthInput): HealthReport {
  const fail: string[] = [];
  const watch: string[] = [];
  const L = HEALTH_LIMITS;
  if (h.stopRequired && h.rulesWithStop < h.rulesTotal) fail.push(`${h.rulesTotal - h.rulesWithStop} of ${h.rulesTotal} rules have no stop`);
  if (h.openUnprotected > 0) fail.push(`${h.openUnprotected} open position(s) without a venue stop`);
  if (h.needsData) {
    if (h.dataAgeMinutes === null) fail.push("no stored price data");
    else if (h.dataAgeMinutes > L.failDataMinutes) fail.push(`price data ${Math.round(h.dataAgeMinutes)} min old`);
    else if (h.dataAgeMinutes > L.watchDataMinutes) watch.push(`price data ${Math.round(h.dataAgeMinutes)} min old`);
  }
  if (h.venueErrors24h >= L.failVenueErrors) fail.push(`${h.venueErrors24h} venue errors in 24h`);
  else if (h.venueErrors24h >= L.watchVenueErrors) watch.push(`${h.venueErrors24h} venue error(s) in 24h`);
  if (h.mcLoss30 !== null) {
    if (h.mcLoss30 >= L.failMcLoss) fail.push(`Monte Carlo 30-day loss probability ${pct(h.mcLoss30)} (${h.mcSample} trades)`);
    else if (h.mcLoss30 >= L.watchMcLoss) watch.push(`Monte Carlo 30-day loss probability ${pct(h.mcLoss30)} (${h.mcSample} trades)`);
  }
  if (h.closed30 >= L.minResultTrades && h.realised30Usd < 0) watch.push(`30-day realised ${h.realised30Usd.toFixed(2)} USD over ${h.closed30} trades`);
  const status: HealthStatus = fail.length > 0 ? "failing" : watch.length > 0 ? "watch" : "healthy";
  const reasons = [...fail, ...watch];
  if (h.mcLoss30 === null) reasons.push(`Monte Carlo not run: ${h.mcSample} closed trade(s), needs ${L.minMcTrades}`);
  return { status, reasons };
}
