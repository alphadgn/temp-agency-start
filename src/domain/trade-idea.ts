import { z } from "zod";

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

/** Validation is evidence quality only, never trading permission. */
export function ideaState(idea: TradeIdea, now: number): { state: IdeaState; reason: string } {
  if (idea.expiresAt !== null && Date.parse(idea.expiresAt) <= now)
    return { state: "expired", reason: "The idea window has ended." };
  const missing: string[] = [];
  if (idea.entryLow === null || idea.entryHigh === null) missing.push("entry range");
  if (idea.venue !== "kalshi" && idea.stop === null) missing.push("stop");
  if (!idea.evidence.length) missing.push("source evidence");
  if (idea.expiresAt === null) missing.push("expiry");
  if (!idea.validation.length) missing.push("validation checks");
  if (missing.length) return { state: "incomplete", reason: `Missing ${missing.join(", ")}.` };
  if (idea.entryHigh! < idea.entryLow!) return { state: "rejected", reason: "Entry range is reversed." };
  if (idea.validation.some((check) => !check.passed)) return { state: "rejected", reason: "One or more evidence checks failed." };
  return { state: "validated", reason: "Evidence checks passed. No trading authority is granted." };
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
