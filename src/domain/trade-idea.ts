import { z } from "zod";

import { SCAN_CHECKLIST } from "@/domain/scan-checklist-config";
import { rewardRiskClears } from "@/domain/scan-indicators";

const positive = z.number().finite().positive().nullable();
export const tradeIdeaSchema = z.object({
  userId: z.string().uuid().nullable(),
  sourceType: z.enum(["desk_rule", "scan", "playbook", "upload", "tournament", "optitrade"]),
  sourceRef: z.string().trim().min(1).max(300),
  mode: z.enum(["research", "paper", "live"]),
  venue: z.string().trim().min(1).max(50),
  instrument: z.string().trim().min(1).max(120),
  direction: z.enum(["long", "short"]),
  strategyId: z.string().uuid().nullable(),
  strategyVersion: z.number().int().positive().nullable(),
  timeframe: z.string().max(50).nullable(),
  orderType: z.string().max(50).nullable(),
  entryLow: positive, entryHigh: positive, stop: positive,
  targets: z.array(z.number().finite().positive()).max(12),
  riskReward: z.number().finite().nullable(),
  sizing: z.record(z.string(), z.unknown()),
  evidence: z.array(z.object({
    source: z.string().trim().min(1), observedAt: z.string().datetime(),
    indicator: z.string().trim().min(1), value: z.unknown(),
    timeframe: z.string().nullable(), calculation: z.string().nullable(),
  })).max(100),
  assumptions: z.record(z.string(), z.unknown()),
  confidence: z.string().nullable(), confidenceMeaning: z.string().nullable(),
  validation: z.array(z.object({ check: z.string(), passed: z.boolean(), detail: z.string() })).max(100),
  invalidation: z.string().nullable(), expiresAt: z.string().datetime().nullable(),
  windowKey: z.string().min(1).max(300),
});
export type TradeIdea = z.infer<typeof tradeIdeaSchema>;
export type IdeaState = "candidate" | "incomplete" | "rejected" | "validated" | "expired";

/** A holder-facing validated row needs a target, 2:1 after costs, and position sizing. It never grants trading permission. */
export function ideaState(idea: TradeIdea, now: number): { state: IdeaState; reason: string } {
  if (idea.expiresAt !== null && Date.parse(idea.expiresAt) <= now)
    return { state: "expired", reason: "The idea window has ended." };
  const missing: string[] = [];
  if (idea.entryLow === null || idea.entryHigh === null) missing.push("entry range");
  if (idea.venue !== "kalshi" && idea.stop === null) missing.push("stop");
  if (!idea.evidence.length) missing.push("source evidence");
  if (idea.expiresAt === null) missing.push("expiry");
  if (!idea.validation.length) missing.push("validation checks");
  if (idea.targets.length === 0) missing.push("target");
  if (!hasPositionSizing(idea.sizing)) missing.push("position sizing");
  if (missing.length) return { state: "incomplete", reason: `Missing ${missing.join(", ")}.` };
  if (idea.entryHigh! < idea.entryLow!) return { state: "rejected", reason: "Entry range is reversed." };
  if (idea.validation.some((check) => !check.passed)) return { state: "rejected", reason: "One or more evidence checks failed." };
  const mission = missionRewardRisk(idea);
  if (mission.ratio === null) return { state: "incomplete", reason: "Missing reward to risk after costs." };
  if (!mission.pass) return { state: "rejected", reason: "Reward to risk is under 2:1 after costs." };
  return {
    state: "validated",
    reason: "Target, 2:1 after costs, and position sizing are present. Evidence checks passed. No trading authority is granted.",
  };
}

function hasPositionSizing(sizing: Record<string, unknown>): boolean {
  return Object.values(sizing).some((value) => {
    if (typeof value === "number") return Number.isFinite(value) && value > 0;
    if (typeof value === "string") return value.trim().length > 0;
    return false;
  });
}

/** Worse entry in the range against the nearest correctly sided target, after the checklist's round-trip cost. */
function missionRewardRisk(idea: TradeIdea): { pass: boolean; ratio: number | null } {
  if (idea.entryLow === null || idea.entryHigh === null || idea.stop === null) return { pass: false, ratio: null };
  const entry = idea.direction === "long" ? Math.max(idea.entryLow, idea.entryHigh) : Math.min(idea.entryLow, idea.entryHigh);
  const sided = idea.targets.filter((price) => (idea.direction === "long" ? price > entry : price < entry));
  if (sided.length === 0) return { pass: false, ratio: null };
  const target = idea.direction === "long" ? Math.min(...sided) : Math.max(...sided);
  const checked = rewardRiskClears({ entry, stop: idea.stop, target, direction: idea.direction });
  const assumption = SCAN_CHECKLIST.rewardRisk.blockingAssumption;
  const ratio = assumption === "taker" ? checked.taker : assumption === "both"
    ? (checked.maker !== null && checked.taker !== null ? Math.min(checked.maker, checked.taker) : null)
    : checked.maker;
  return { pass: checked.pass, ratio };
}

/** Stable JSON keeps property-order changes out of the deduplication fingerprint. */
export function stableIdeaJson(value: unknown): string {
  if (value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(stableIdeaJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const row = value as Record<string, unknown>;
    return `{${Object.keys(row).sort().map((key) => `${JSON.stringify(key)}:${stableIdeaJson(row[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
