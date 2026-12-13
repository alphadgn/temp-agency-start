/**
 * Continuous learning records. Three layers, versioned, role-specific.
 * A record comes from a closed trade or a cycle verdict. Gates stay in code.
 * Nothing here places an order or scores itself.
 */

export const MEMORY_LAYERS = ["working", "episodic", "semantic"] as const;
export type MemoryLayer = (typeof MEMORY_LAYERS)[number];

export const LEARNING_SOURCES = ["closed_trade", "cycle_verdict"] as const;
export type LearningSource = (typeof LEARNING_SOURCES)[number];

export const LEARNING_ROLES = [
  "researcher",
  "fact_checker",
  "qc",
  "chief_of_staff",
  "senior_technical_analyst_1",
  "senior_technical_advisor",
] as const;
export type LearningRole = (typeof LEARNING_ROLES)[number];

export interface LearningRecord {
  readonly id: string;
  readonly role: LearningRole;
  readonly layer: MemoryLayer;
  readonly version: number;
  readonly source: LearningSource;
  readonly sourceId: string;
  readonly body: string;
  readonly createdAt: string;
}

export interface ClosedTradeOutcome {
  readonly id: string;
  readonly closedAt: string;
  readonly realisedUsd: number | null;
  readonly mode: "paper" | "live";
}

const ROLES = new Set<string>(LEARNING_ROLES);

export function nextLearningVersion(priorVersions: readonly number[]): number {
  const highest = priorVersions.reduce((max, version) => (Number.isInteger(version) && version > max ? version : max), 0);
  return highest + 1;
}

export function learningFromClosedTrade(trade: ClosedTradeOutcome, role: LearningRole, version: number, nowIso: string): LearningRecord | null {
  if (!trade.id.trim() || Number.isNaN(Date.parse(trade.closedAt))) return null;
  if (!Number.isInteger(version) || version < 1) return null;
  const result = trade.realisedUsd === null || !Number.isFinite(trade.realisedUsd)
    ? "closed with no realised figure recorded"
    : `closed ${trade.mode} with realised ${trade.realisedUsd} USD`;
  return {
    id: "",
    role,
    layer: "episodic",
    version,
    source: "closed_trade",
    sourceId: trade.id,
    body: `Closed trade ${trade.id} ${result}. Recorded ${nowIso}. This is an outcome record. It does not change a gate.`,
    createdAt: nowIso,
  };
}

export function learningFromCycle(input: {
  readonly cycleId: string;
  readonly passed: number;
  readonly failed: number;
  readonly at: string;
  readonly version: number;
}): LearningRecord | null {
  if (!input.cycleId.trim() || !Number.isInteger(input.version) || input.version < 1) return null;
  if (!Number.isInteger(input.passed) || !Number.isInteger(input.failed) || input.passed < 0 || input.failed < 0) return null;
  return {
    id: "",
    role: "chief_of_staff",
    layer: "working",
    version: input.version,
    source: "cycle_verdict",
    sourceId: input.cycleId,
    body: `Cycle ${input.cycleId}: ${input.passed} passed, ${input.failed} failed. Recorded ${input.at}. Deterministic gates stay in code.`,
    createdAt: input.at,
  };
}

/** Latest version of each source for one role and layer. Older versions stay in the list passed in; this returns the current set. */
export function retrieveLearning(
  records: readonly LearningRecord[],
  role: string,
  layer: MemoryLayer,
): readonly LearningRecord[] {
  if (!ROLES.has(role)) return [];
  const latest = new Map<string, LearningRecord>();
  for (const record of records) {
    if (record.role !== role || record.layer !== layer) continue;
    const key = `${record.source}:${record.sourceId}`;
    const prior = latest.get(key);
    if (!prior || record.version > prior.version) latest.set(key, record);
  }
  return [...latest.values()].sort((a, b) => a.sourceId.localeCompare(b.sourceId));
}
