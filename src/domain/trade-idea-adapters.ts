import { SCAN_CHECKLIST } from "./scan-checklist-config";
import type { TradeIdea } from "./trade-idea";
import type { ScanChecklist } from "./scan-checklist";

export function scanIdea(input: {
  slot: string; instrument: string; checklist: ScanChecklist; observedAt: string;
  expiresAt: string; validation: TradeIdea["validation"]; evidence: TradeIdea["evidence"];
}): TradeIdea | null {
  const c = input.checklist;
  if (c.baseLean === "no_trade") return null;
  return {
    userId: null, sourceType: "scan", sourceRef: `${input.slot}:${input.instrument}`,
    mode: "research", venue: "kraken", instrument: input.instrument, direction: c.baseLean,
    strategyId: null, strategyVersion: null, timeframe: "4h", orderType: null,
    entryLow: c.price, entryHigh: c.price, stop: c.invalidation, targets: c.target === null ? [] : [c.target],
    riskReward: c.makerRatio, sizing: {}, evidence: input.evidence,
    assumptions: { makerRoundTripPct: SCAN_CHECKLIST.rewardRisk.makerRoundTripPct, takerRoundTripPct: SCAN_CHECKLIST.rewardRisk.takerRoundTripPct, meaning: "Scan checklist assumptions, not holder venue fees." },
    confidence: c.confidence, confidenceMeaning: "Checklist confidence, not a predicted probability of profit.",
    validation: input.validation, invalidation: c.reason, expiresAt: input.expiresAt, windowKey: input.slot,
  };
}

/** Playbook observation only; missing price/stop remains incomplete, never a default price. */
export function playbookIdea(input: {
  userId: string; entryId: string; venue: string; asset: string; signalAt: string;
  observedPrice: number | null; why: readonly string[]; conditions: Record<string, unknown>;
}): TradeIdea {
  return {
    userId: input.userId, sourceType: "playbook", sourceRef: input.entryId,
    mode: "paper", venue: input.venue, instrument: input.asset, direction: "long",
    strategyId: null, strategyVersion: null, timeframe: null, orderType: null,
    entryLow: input.observedPrice, entryHigh: input.observedPrice, stop: null, targets: [],
    riskReward: null, sizing: {}, evidence: [{ source: `playbook:${input.entryId}`, observedAt: input.signalAt,
      indicator: "matched conditions", value: input.conditions, timeframe: null, calculation: input.why.join("; ") }],
    assumptions: {}, confidence: null, confidenceMeaning: null,
    validation: [{ check: "matched", passed: true, detail: input.why.join("; ") }],
    invalidation: null, expiresAt: new Date(Date.parse(input.signalAt) + 60 * 60_000).toISOString(),
    windowKey: input.signalAt,
  };
}
