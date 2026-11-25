import { describe, expect, it } from "vitest";
import {
  clampAgentLimits,
  computeConfigHash,
  DEFAULT_UNIFIED_CONFIG,
  validateUnifiedConfig,
  type UnifiedConfigInput,
} from "@/domain/unified-config";

const VALID_INPUT: UnifiedConfigInput = {
  totalCapitalUsd: 5000,
  maxAllocatedCapitalUsd: 4000,
  maxCapitalPerAgentUsd: 1000,
  maxCapitalPerStrategyUsd: 2000,
  maxPositionSizeUsd: 500,
  maxConcurrentPositions: 4,
  maxDailyExposureUsd: 2000,
  maxLossPerTradeUsd: 50,
  maxDailyLossUsd: 250,
  maxDrawdownPct: 8.5,
  minCashReservePct: 30,
  maxAssetExposureUsd: 1500,
};

describe("unified trading configuration", () => {
  it("accepts consistent allocations within known equity", () => {
    expect(validateUnifiedConfig(VALID_INPUT, 5500)).toEqual([]);
  });

  it("rejects conflicting limits and allocations exceeding available capital", () => {
    const errors = validateUnifiedConfig(
      {
        ...VALID_INPUT,
        totalCapitalUsd: 6000,
        maxPositionSizeUsd: 1500,
        maxLossPerTradeUsd: 300,
      },
      5000,
    );
    expect(errors.length).toBeGreaterThanOrEqual(3);
    expect(errors.some((e) => e.includes("exceeds available account capital"))).toBe(true);
    expect(errors.some((e) => e.includes("cannot exceed max capital per agent"))).toBe(true);
    expect(errors.some((e) => e.includes("cannot exceed max daily loss"))).toBe(true);
  });

  it("produces deterministic config hashes independent of suspension array order", () => {
    const a = computeConfigHash({
      ...DEFAULT_UNIFIED_CONFIG,
      suspendedProviders: ["robinhood", "kraken"],
      suspendedAgents: [67, 30],
    });
    const b = computeConfigHash({
      ...DEFAULT_UNIFIED_CONFIG,
      suspendedProviders: ["kraken", "robinhood"],
      suspendedAgents: [30, 67],
    });
    expect(a).toBe(b);
    expect(a.startsWith("cfg_")).toBe(true);
  });

  it("clamps agent limits so agents can never exceed global limits", () => {
    const globalCfg = {
      ...DEFAULT_UNIFIED_CONFIG,
      maxPositionSizeUsd: 500,
      maxDailyExposureUsd: 2000,
      maxConcurrentPositions: 4,
    };
    const clamped = clampAgentLimits(globalCfg, {
      maxPositionSizeUsd: 900,
      maxDailyExposureUsd: 1200,
      maxConcurrentPositions: 10,
    });
    expect(clamped).toEqual({
      maxPositionSizeUsd: 500,
      maxDailyExposureUsd: 1200,
      maxConcurrentPositions: 4,
    });
  });
});