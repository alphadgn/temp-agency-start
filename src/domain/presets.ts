import { CANONICAL_HEADERS, type StrategyRule } from "@/domain/strategy";

/**
 * The house strategies. A holder who does not want to write their own rules
 * picks one of these, and it is stored and armed exactly like an uploaded
 * file: same columns, same validation, same record. Nothing here is hidden.
 */

export type PresetId = "cautious" | "balanced" | "aggressive";

export const PRESET_IDS: readonly PresetId[] = ["cautious", "balanced", "aggressive"];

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

const KNOBS: Record<PresetId, Knobs> = {
  cautious: {
    minDays: 2,
    maxDays: 21,
    minLiquidity: 25_000,
    minVolume: 5_000,
    floor: 8,
    stake: 25,
    shares: 100,
    openPositions: 2,
    dailyCap: 50,
    slippagePoints: 2,
    spotFloor: 2,
  },
  balanced: {
    minDays: 1,
    maxDays: 30,
    minLiquidity: 10_000,
    minVolume: 2_500,
    floor: 6,
    stake: 50,
    shares: 200,
    openPositions: 3,
    dailyCap: 150,
    slippagePoints: 3,
    spotFloor: 1.5,
  },
  aggressive: {
    minDays: 0,
    maxDays: 45,
    minLiquidity: 5_000,
    minVolume: 1_000,
    floor: 4,
    stake: 100,
    shares: 400,
    openPositions: 5,
    dailyCap: 400,
    slippagePoints: 5,
    spotFloor: 1,
  },
};

export const PRESETS: Record<PresetId, PresetShape> = {
  cautious: {
    id: "cautious",
    name: "House: Cautious",
    summary: "Widest gap demanded, $25 a trade, at most two positions open.",
    detail:
      "Acts on a gap of 8 points or more on a prediction market, or 2 percent from fair value on spot, stakes at most $25 a trade, holds two positions at once and spends at most $50 a day. It will stand aside most runs, and that is the point of it.",
  },
  balanced: {
    id: "balanced",
    name: "House: Balanced",
    summary: "A middling gap demanded, $50 a trade, three positions.",
    detail:
      "Acts on a gap of 6 points or more on a prediction market, or 1.5 percent from fair value on spot, stakes at most $50 a trade, holds three positions at once and spends at most $150 a day.",
  },
  aggressive: {
    id: "aggressive",
    name: "House: Aggressive",
    summary: "Smallest gap accepted, $100 a trade, five positions.",
    detail:
      "Acts on a gap of 4 points or more on a prediction market, or 1 percent from fair value on spot, stakes at most $100 a trade, holds five positions at once and spends at most $400 a day. It trades more often and loses more often.",
  },
};

const ASSETS = ["BTC", "ETH", "SOL"] as const;

export function presetRules(id: PresetId): StrategyRule[] {
  const k = KNOBS[id];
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
    max_bucket_exposure_usd: null,
    spot_edge_floor_points: k.spotFloor,
  }));
}

/** The same rules written out as the file a holder could have uploaded. */
export function presetCsv(id: PresetId): string {
  const rows = presetRules(id).map((r) =>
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
