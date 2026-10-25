import { CANONICAL_HEADERS, type StrategyRule } from "@/domain/strategy";

/**
 * The house strategies. A holder who does not want to write their own rules
 * picks one of these, and it is stored and armed exactly like an uploaded
 * file: same columns, same validation, same record. Nothing here is hidden.
 */

export type PresetId = "cautious" | "balanced" | "aggressive";

export const PRESET_IDS: readonly PresetId[] = ["balanced", "cautious", "aggressive"];

/** The family every house strategy belongs to. */
export const PRESET_FAMILY = "Re-entry strategy";
export const PRESET_THEME =
  "Buys when the price moves a set % away from its recent hourly average: a dip below it or a breakout above it, as chosen under Buy entry. Buy-only spot; sizing, daily cap, open-position, slippage and liquidity limits all apply.";

export interface PresetShape {
  readonly id: PresetId;
  readonly name: string;
  readonly summary: string;
  readonly detail: string;
}

interface Knobs {
  readonly minDays: number;
  readonly maxDays: number;
  readonly minLiquidity: number;
  readonly minVolume: number;
  readonly floor: number;
  readonly stake: number;
  readonly shares: number;
  readonly openPositions: number;
  readonly dailyCap: number;
  readonly slippagePoints: number;
  /** The spot floor, in percent away from a twenty bar mean. */
  readonly spotFloor: number;
}

/** The stop-loss every house rule carries, % below the fill. */
export const HOUSE_STOP_LOSS_PCT = 3.5;

const KNOBS: Record<PresetId, Knobs> = {
  cautious: {
    minDays: 2,
    maxDays: 21,
    minLiquidity: 25_000,
    minVolume: 5_000,
    floor: 8,
    stake: 10,
    shares: 100,
    openPositions: 2,
    dailyCap: 20,
    slippagePoints: 2,
    spotFloor: 2,
  },
  balanced: {
    minDays: 1,
    maxDays: 30,
    minLiquidity: 10_000,
    minVolume: 2_500,
    floor: 6,
    stake: 25,
    shares: 200,
    openPositions: 3,
    dailyCap: 60,
    slippagePoints: 3,
    spotFloor: 1.5,
  },
  aggressive: {
    minDays: 0,
    maxDays: 45,
    minLiquidity: 5_000,
    minVolume: 1_000,
    floor: 4,
    stake: 50,
    shares: 400,
    openPositions: 5,
    dailyCap: 150,
    slippagePoints: 5,
    spotFloor: 1,
  },
};

export const PRESETS: Record<PresetId, PresetShape> = {
  cautious: {
    id: "cautious",
    name: "Re-entry strategy: deeper dip (2%)",
    summary: `Widest gap demanded, $${KNOBS.cautious.stake} a trade, at most two positions open.`,
    detail: `Acts on a gap of 8 points or more on a prediction market, or 2 percent from fair value on spot, stakes at most $${KNOBS.cautious.stake} a trade, holds two positions at once and spends at most $${KNOBS.cautious.dailyCap} a day. It will stand aside most runs, and that is the point of it.`,
  },
  balanced: {
    id: "balanced",
    name: "Re-entry strategy",
    summary: `A middling gap demanded, $${KNOBS.balanced.stake} a trade, three positions.`,
    detail: `Acts on a gap of 6 points or more on a prediction market, or 1.5 percent from fair value on spot, stakes at most $${KNOBS.balanced.stake} a trade, holds three positions at once and spends at most $${KNOBS.balanced.dailyCap} a day.`,
  },
  aggressive: {
    id: "aggressive",
    name: "Re-entry strategy: shallow dip (1%)",
    summary: `Smallest gap accepted, $${KNOBS.aggressive.stake} a trade, five positions.`,
    detail: `Acts on a gap of 4 points or more on a prediction market, or 1 percent from fair value on spot, stakes at most $${KNOBS.aggressive.stake} a trade, holds five positions at once and spends at most $${KNOBS.aggressive.dailyCap} a day. It trades more often and loses more often.`,
  },
};

/**
 * The holder's own money limits on a house strategy: what one trade may stake
 * and what a day may spend. Their call and their risk; the gap each strategy
 * demands is not changed by them.
 */
export interface PresetLimits {
  readonly stakeUsd: number;
  readonly dailyCapUsd: number;
}

export const LIMIT_BOUNDS = { minUsd: 1, maxStakeUsd: 10_000, maxDailyUsd: 100_000 } as const;

export function defaultLimits(id: PresetId): PresetLimits {
  return { stakeUsd: KNOBS[id].stake, dailyCapUsd: KNOBS[id].dailyCap };
}

/** Why these limits cannot be used, or null when they can. */
export function limitsProblem(l: PresetLimits): string | null {
  if (!Number.isFinite(l.stakeUsd) || l.stakeUsd < LIMIT_BOUNDS.minUsd) {
    return `A trade must stake at least $${LIMIT_BOUNDS.minUsd}.`;
  }
  if (l.stakeUsd > LIMIT_BOUNDS.maxStakeUsd) {
    return `A trade can stake at most $${LIMIT_BOUNDS.maxStakeUsd.toLocaleString()}.`;
  }
  if (!Number.isFinite(l.dailyCapUsd) || l.dailyCapUsd < l.stakeUsd) {
    return "The daily limit must be at least one trade's stake.";
  }
  if (l.dailyCapUsd > LIMIT_BOUNDS.maxDailyUsd) {
    return `The daily limit can be at most $${LIMIT_BOUNDS.maxDailyUsd.toLocaleString()}.`;
  }
  return null;
}

/**
 * Which money limits are in force. The armed strategy's rules are the only
 * limits the desk enforces; the Hire page's per-preset numbers are a draft
 * kept in this browser that becomes a strategy only when the holder hires
 * with that preset (and it then replaces the armed one). So the effective
 * numbers are the armed rules' (the strictest rule when rules differ), never
 * a draft the desk does not read, and the sentence says which one wins.
 */
export function limitsInForce(
  armed: { readonly name: string; readonly rules: readonly { readonly max_stake_usd: number; readonly daily_cap_usd: number }[] } | null,
  draft: PresetLimits | null,
  presetName: string,
): { readonly stakeUsd: number | null; readonly dailyCapUsd: number | null; readonly sentence: string } {
  const stake = armed && armed.rules.length > 0 ? Math.min(...armed.rules.map((r) => r.max_stake_usd)) : null;
  const daily = armed && armed.rules.length > 0 ? Math.min(...armed.rules.map((r) => r.daily_cap_usd)) : null;
  if (stake === null || daily === null) {
    return draft
      ? { stakeUsd: draft.stakeUsd, dailyCapUsd: draft.dailyCapUsd, sentence: `Nothing is armed: these limits apply once you hire with ${presetName}.` }
      : { stakeUsd: null, dailyCapUsd: null, sentence: "Nothing is armed, so no limit is in force yet." };
  }
  if (!draft) return { stakeUsd: stake, dailyCapUsd: daily, sentence: `${armed!.name} is armed and its rules are the limits in force.` };
  const same = draft.stakeUsd === stake && draft.dailyCapUsd === daily;
  return {
    stakeUsd: stake,
    dailyCapUsd: daily,
    sentence: same
      ? `${armed!.name} is armed with the same limits.`
      : `In force today: ${armed!.name}'s rules ($${stake} a trade, $${daily} a day). The limits below apply only if you hire with ${presetName}, which replaces the armed strategy; until then the armed rules win.`,
  };
}

const ASSETS = ["BTC", "ETH", "SOL"] as const;

export function presetRules(id: PresetId, limits?: PresetLimits): StrategyRule[] {
  const k = limits
    ? { ...KNOBS[id], stake: limits.stakeUsd, dailyCap: limits.dailyCapUsd }
    : KNOBS[id];
  return ASSETS.map((asset) => ({
    asset,
    direction: "any" as const,
    min_days: k.minDays,
    max_days: k.maxDays,
    min_liquidity_usd: k.minLiquidity,
    min_volume24h_usd: k.minVolume,
    edge_floor_points: k.floor,
    max_stake_usd: k.stake,
    max_shares: k.shares,
    outcome: "auto" as const,
    max_open_positions: k.openPositions,
    daily_cap_usd: k.dailyCap,
    slippage_points: k.slippagePoints,
    slippage_bps: 50,
    notes: `${PRESETS[id].name}: ${asset}`,
    max_symbol_exposure_usd: null,
    take_profit_pct: null,
    // Every rule needs a stop: the house stop, 3.5% below the fill (set by the holder 2026-10-25).
    stop_loss_pct: HOUSE_STOP_LOSS_PCT,
    trailing_stop_pct: HOUSE_STOP_LOSS_PCT,
    max_hold_hours: null,
    venue: null,
    spot_entry: "both",
    rsi_buy_below: null,
    rsi_sell_above: null,
    max_bucket_exposure_usd: null,
    spot_edge_floor_points: k.spotFloor,
  }));
}

/** The same rules written out as the file a holder could have uploaded. */
export function presetCsv(id: PresetId, limits?: PresetLimits): string {
  const rows = presetRules(id, limits).map((r) =>
    [
      r.asset,
      r.direction,
      r.min_days,
      r.max_days,
      r.min_liquidity_usd,
      r.min_volume24h_usd,
      r.edge_floor_points,
      r.max_stake_usd,
      r.max_shares,
      r.outcome,
      r.max_open_positions,
      r.daily_cap_usd,
      r.slippage_points,
      r.notes,
      r.spot_edge_floor_points ?? "",
    ].join(","),
  );
  return `${[...CANONICAL_HEADERS, "spot_edge_floor_points"].join(",")}\n${rows.join("\n")}\n`;
}

export function presetSpotFloor(id: PresetId): number {
  return KNOBS[id].spotFloor;
}

export function presetEdgeFloor(id: PresetId): number {
  return KNOBS[id].floor;
}

export function presetStakeUsd(id: PresetId): number {
  return KNOBS[id].stake;
}
