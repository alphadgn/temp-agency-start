/**
 * Three-layer memory for the Think Tank. Working notes, episodic outcomes,
 * and versioned role knowledge. Retrieval is by role. Scores are not stored.
 * Deterministic gates stay in code. Nothing here places an order.
 */

export const MEMORY_LAYERS = ["working", "episodic", "semantic"] as const;
export type MemoryLayer = (typeof MEMORY_LAYERS)[number];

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
  readonly role: LearningRole;
  readonly layer: MemoryLayer;
  readonly version: number;
  readonly kind: "cycle_verdict" | "closed_trade";
  readonly body: string;
  readonly sourceRef: string;
  readonly at: string;
}

export function nextLearningVersion(existing: readonly Pick<LearningRecord, "role" | "layer" | "version">[], role: LearningRole, layer: MemoryLayer): number {
  const versions = existing.filter((row) => row.role === role && row.layer === layer).map((row) => row.version);
  const max = versions.length ? Math.max(...versions) : 0;
  return max + 1;
}

export function retrieveLearning(records: readonly LearningRecord[], role: LearningRole, layer: MemoryLayer): readonly LearningRecord[] {
  return records
    .filter((row) => row.role === role && row.layer === layer)
    .sort((a, b) => a.version - b.version || a.at.localeCompare(b.at));
}

export function learningFromCycle(input: {
  readonly slot: string;
  readonly passed: number;
  readonly failed: number;
  readonly at: string;
  readonly priorVersions: number;
}): LearningRecord {
  const version = Math.max(0, Math.floor(input.priorVersions)) + 1;
  return {
    role: "chief_of_staff",
    layer: "episodic",
    version,
    kind: "cycle_verdict",
    body: `Cycle ${input.slot} finished with ${input.passed} passes and ${input.failed} fails. This is a record, not a strategy change.`,
    sourceRef: `cycle:${input.slot}`,
    at: input.at,
  };
}

/** A closed trade can become an episodic record. An open trade does not. */
export function learningFromClosedTrade(input: {
  readonly role: LearningRole;
  readonly tradeId: string;
  readonly closed: boolean;
  readonly outcome: string;
  readonly at: string;
  readonly priorVersions: number;
}): LearningRecord | null {
  if (!input.closed || !input.tradeId.trim() || !input.outcome.trim()) return null;
  const version = Math.max(0, Math.floor(input.priorVersions)) + 1;
  return {
    role: input.role,
    layer: "episodic",
    version,
    kind: "closed_trade",
    body: input.outcome.trim().slice(0, 2000),
    sourceRef: `trade:${input.tradeId.trim()}`,
    at: input.at,
  };
}
