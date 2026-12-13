/**
 * Continuous learning. Three layers: working (this cycle), episodic (outcomes),
 * semantic (versioned knowledge). Deterministic gates stay in code. A learning
 * record never places an order and never changes a gate.
 */

export type MemoryLayer = "working" | "episodic" | "semantic";
export type LearningSource = "closed_trade" | "cycle_verdict";

export interface LearningRecord {
  readonly id: string;
  readonly role: string;
  readonly layer: MemoryLayer;
  readonly version: number;
  readonly body: string;
  readonly source: LearningSource;
  readonly supersedes: string | null;
  readonly at: string;
}

export function learningFromCycle(input: {
  readonly id: string;
  readonly role: string;
  readonly body: string;
  readonly at: string;
}): LearningRecord | null {
  const body = input.body.trim();
  if (!body || !input.role.trim() || !input.id.trim()) return null;
  return {
    id: input.id,
    role: input.role.trim(),
    layer: "episodic",
    version: 1,
    body,
    source: "cycle_verdict",
    supersedes: null,
    at: input.at,
  };
}

export function learningFromClosedTrade(input: {
  readonly id: string;
  readonly role: string;
  readonly body: string;
  readonly at: string;
}): LearningRecord | null {
  const body = input.body.trim();
  if (!body || !input.role.trim() || !input.id.trim()) return null;
  return {
    id: input.id,
    role: input.role.trim(),
    layer: "episodic",
    version: 1,
    body,
    source: "closed_trade",
    supersedes: null,
    at: input.at,
  };
}

/** A new version supersedes the prior semantic record. The old row stays. */
export function nextLearningVersion(prior: LearningRecord, input: { readonly id: string; readonly body: string; readonly at: string }): LearningRecord | null {
  if (prior.layer === "working") return null;
  const body = input.body.trim();
  if (!body || !input.id.trim()) return null;
  return {
    id: input.id,
    role: prior.role,
    layer: "semantic",
    version: prior.version + 1,
    body,
    source: prior.source,
    supersedes: prior.id,
    at: input.at,
  };
}

export function retrieveForRole(
  records: readonly LearningRecord[],
  role: string,
  layer: MemoryLayer,
): LearningRecord[] {
  return records
    .filter((row) => row.role === role && row.layer === layer)
    .sort((a, b) => a.version - b.version || a.at.localeCompare(b.at));
}

export function versionHistory(records: readonly LearningRecord[], id: string): LearningRecord[] {
  const byId = new Map(records.map((row) => [row.id, row]));
  const chain: LearningRecord[] = [];
  let cursor = byId.get(id) ?? null;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    chain.push(cursor);
    cursor = cursor.supersedes ? byId.get(cursor.supersedes) ?? null : null;
  }
  return chain.reverse();
}
