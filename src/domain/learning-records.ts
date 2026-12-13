/**
 * Continuous learning as application data. Three layers, versioned, role
 * scoped. A record cannot change a deterministic gate. Nothing here places
 * an order or edits the codebase.
 */

export const MEMORY_LAYERS = ["working", "cycle", "durable"] as const;
export type MemoryLayer = (typeof MEMORY_LAYERS)[number];

export interface LearningRecord {
  readonly role: string;
  readonly layer: MemoryLayer;
  readonly version: number;
  readonly body: string;
  readonly changesGate: false;
}

export function learningRecord(input: {
  readonly role: string;
  readonly layer: MemoryLayer;
  readonly version: number;
  readonly body: string;
}): LearningRecord {
  const version = Number.isFinite(input.version) ? Math.max(1, Math.floor(input.version)) : 1;
  return {
    role: input.role.trim(),
    layer: input.layer,
    version,
    body: input.body.trim(),
    changesGate: false,
  };
}

export function nextLearningVersion(priorVersions: readonly number[]): number {
  const highest = priorVersions.reduce((max, version) => Math.max(max, Math.floor(version)), 0);
  return highest + 1;
}

/** Deterministic gates stay in code. A learning record is not a gate edit. */
export function learningGateProblem(record: { readonly changesGate: boolean }): string | null {
  if (record.changesGate) return "A learning record cannot change a deterministic gate.";
  return null;
}
