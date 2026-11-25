import { z } from "zod";

/**
 * Unified Live Trading Configuration domain model.
 * Pure: validates capital allocations, risk limits, suspension lists,
 * computes a deterministic configuration hash, and clamps agent limits
 * so no agent can ever exceed global caps.
 */

export const PROVIDERS = ["kraken", "robinhood", "polymarket", "kalshi"] as const;
export type TradingProvider = (typeof PROVIDERS)[number];

export interface UnifiedTradingConfig {
  readonly totalCapitalUsd: number | null;
  readonly maxAllocatedCapitalUsd: number | null;
  readonly maxCapitalPerAgentUsd: number | null;
  readonly maxCapitalPerStrategyUsd: number | null;
  readonly maxPositionSizeUsd: number | null;
  readonly maxConcurrentPositions: number | null;
  readonly maxDailyExposureUsd: number | null;
  readonly maxLossPerTradeUsd: number | null;
  readonly maxDailyLossUsd: number | null;
  readonly maxDrawdownPct: number;
  readonly minCashReservePct: number;
  readonly maxAssetExposureUsd: number | null;
  readonly suspendedProviders: readonly TradingProvider[];
  readonly suspendedAgents: readonly number[];
  readonly suspendedStrategies: readonly string[];
  readonly configHash: string;
  readonly updatedAt: string | null;
}

export const DEFAULT_UNIFIED_CONFIG: UnifiedTradingConfig = {
  totalCapitalUsd: null,
  maxAllocatedCapitalUsd: null,
  maxCapitalPerAgentUsd: null,
  maxCapitalPerStrategyUsd: null,
  maxPositionSizeUsd: null,
  maxConcurrentPositions: 4,
  maxDailyExposureUsd: null,
  maxLossPerTradeUsd: null,
  maxDailyLossUsd: null,
  maxDrawdownPct: 8.5,
  minCashReservePct: 30,
  maxAssetExposureUsd: null,
  suspendedProviders: [],
  suspendedAgents: [],
  suspendedStrategies: [],
  configHash: "",
  updatedAt: null,
};

const optionalPositive = z.number().finite().positive().nullable();

export const unifiedConfigInputSchema = z.object({
  totalCapitalUsd: optionalPositive,
  maxAllocatedCapitalUsd: optionalPositive,
  maxCapitalPerAgentUsd: optionalPositive,
  maxCapitalPerStrategyUsd: optionalPositive,
  maxPositionSizeUsd: optionalPositive,
  maxConcurrentPositions: z.number().int().positive().max(100).nullable(),
  maxDailyExposureUsd: optionalPositive,
  maxLossPerTradeUsd: optionalPositive,
  maxDailyLossUsd: optionalPositive,
  maxDrawdownPct: z.number().finite().positive().max(100),
  minCashReservePct: z.number().finite().min(0).max(99),
  maxAssetExposureUsd: optionalPositive,
});

export type UnifiedConfigInput = z.infer<typeof unifiedConfigInputSchema>;

/** Reject contradictory or unsafe capital and risk combinations. */
export function validateUnifiedConfig(
  input: UnifiedConfigInput,
  knownEquityUsd: number | null,
): readonly string[] {
  const errors: string[] = [];
  const capBase = input.totalCapitalUsd ?? knownEquityUsd;

  if (
    input.totalCapitalUsd !== null &&
    knownEquityUsd !== null &&
    knownEquityUsd > 0 &&
    input.totalCapitalUsd > knownEquityUsd * 1.001
  ) {
    errors.push(
      `Total trading capital ($${input.totalCapitalUsd.toFixed(2)}) exceeds available account capital ($${knownEquityUsd.toFixed(2)}).`,
    );
  }

  if (
    input.maxAllocatedCapitalUsd !== null &&
    capBase !== null &&
    input.maxAllocatedCapitalUsd > capBase
  ) {
    errors.push(
      `Max allocated capital ($${input.maxAllocatedCapitalUsd.toFixed(2)}) cannot exceed total capital ($${capBase.toFixed(2)}).`,
    );
  }

  const allocCeiling = input.maxAllocatedCapitalUsd ?? capBase;
  if (
    input.maxCapitalPerAgentUsd !== null &&
    allocCeiling !== null &&
    input.maxCapitalPerAgentUsd > allocCeiling
  ) {
    errors.push(
      `Max capital per agent ($${input.maxCapitalPerAgentUsd.toFixed(2)}) cannot exceed allocated capital ($${allocCeiling.toFixed(2)}).`,
    );
  }

  if (
    input.maxCapitalPerStrategyUsd !== null &&
    allocCeiling !== null &&
    input.maxCapitalPerStrategyUsd > allocCeiling
  ) {
    errors.push(
      `Max capital per strategy ($${input.maxCapitalPerStrategyUsd.toFixed(2)}) cannot exceed allocated capital ($${allocCeiling.toFixed(2)}).`,
    );
  }

  if (
    input.maxPositionSizeUsd !== null &&
    input.maxCapitalPerAgentUsd !== null &&
    input.maxPositionSizeUsd > input.maxCapitalPerAgentUsd
  ) {
    errors.push(
      `Max position size ($${input.maxPositionSizeUsd.toFixed(2)}) cannot exceed max capital per agent ($${input.maxCapitalPerAgentUsd.toFixed(2)}).`,
    );
  }

  if (
    input.maxPositionSizeUsd !== null &&
    input.maxAssetExposureUsd !== null &&
    input.maxPositionSizeUsd > input.maxAssetExposureUsd
  ) {
    errors.push(
      `Max position size ($${input.maxPositionSizeUsd.toFixed(2)}) cannot exceed max asset exposure ($${input.maxAssetExposureUsd.toFixed(2)}).`,
    );
  }

  if (
    input.maxLossPerTradeUsd !== null &&
    input.maxDailyLossUsd !== null &&
    input.maxLossPerTradeUsd > input.maxDailyLossUsd
  ) {
    errors.push(
      `Max loss per trade ($${input.maxLossPerTradeUsd.toFixed(2)}) cannot exceed max daily loss ($${input.maxDailyLossUsd.toFixed(2)}).`,
    );
  }

  if (
    input.maxPositionSizeUsd !== null &&
    input.maxDailyExposureUsd !== null &&
    input.maxPositionSizeUsd > input.maxDailyExposureUsd
  ) {
    errors.push(
      `Max position size ($${input.maxPositionSizeUsd.toFixed(2)}) cannot exceed max daily exposure ($${input.maxDailyExposureUsd.toFixed(2)}).`,
    );
  }

  return errors;
}

/** Deterministic FNV-1a canonical hash of configuration values (browser + worker safe). */
export function computeConfigHash(
  cfg: Omit<UnifiedTradingConfig, "configHash" | "updatedAt">,
): string {
  const canonical = JSON.stringify({
    totalCapitalUsd: cfg.totalCapitalUsd,
    maxAllocatedCapitalUsd: cfg.maxAllocatedCapitalUsd,
    maxCapitalPerAgentUsd: cfg.maxCapitalPerAgentUsd,
    maxCapitalPerStrategyUsd: cfg.maxCapitalPerStrategyUsd,
    maxPositionSizeUsd: cfg.maxPositionSizeUsd,
    maxConcurrentPositions: cfg.maxConcurrentPositions,
    maxDailyExposureUsd: cfg.maxDailyExposureUsd,
    maxLossPerTradeUsd: cfg.maxLossPerTradeUsd,
    maxDailyLossUsd: cfg.maxDailyLossUsd,
    maxDrawdownPct: cfg.maxDrawdownPct,
    minCashReservePct: cfg.minCashReservePct,
    maxAssetExposureUsd: cfg.maxAssetExposureUsd,
    suspendedProviders: [...cfg.suspendedProviders].sort(),
    suspendedAgents: [...cfg.suspendedAgents].sort((a, b) => a - b),
    suspendedStrategies: [...cfg.suspendedStrategies].sort(),
  });
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < canonical.length; i++) {
    const c = canonical.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `cfg_${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

/** Agents may carry stricter local limits, never looser than the global config. */
export function clampAgentLimits(
  globalCfg: UnifiedTradingConfig,
  agentOverride: {
    readonly maxPositionSizeUsd?: number | null;
    readonly maxDailyExposureUsd?: number | null;
    readonly maxConcurrentPositions?: number | null;
  },
): {
  readonly maxPositionSizeUsd: number | null;
  readonly maxDailyExposureUsd: number | null;
  readonly maxConcurrentPositions: number | null;
} {
  const clampMin = (a: number | null, b: number | null | undefined): number | null => {
    if (a === null && (b === null || b === undefined)) return null;
    if (a === null) return b ?? null;
    if (b === null || b === undefined) return a;
    return Math.min(a, b);
  };
  return {
    maxPositionSizeUsd: clampMin(globalCfg.maxPositionSizeUsd, agentOverride.maxPositionSizeUsd),
    maxDailyExposureUsd: clampMin(globalCfg.maxDailyExposureUsd, agentOverride.maxDailyExposureUsd),
    maxConcurrentPositions: clampMin(globalCfg.maxConcurrentPositions, agentOverride.maxConcurrentPositions),
  };
}