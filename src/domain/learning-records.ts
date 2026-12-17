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

/** Role-scoped retrieval, oldest version first. Other roles are omitted. */
export function learningForRole<T extends { readonly role: string; readonly version: number }>(records: readonly T[], role: string): T[] {
  const wanted = role.trim();
  return records.filter((record) => record.role === wanted).sort((a, b) => a.version - b.version);
}

export interface ClosedTradeOutcome {
  readonly mode: string;
  readonly realisedUsd: number;
}

/** Aggregate only. Paper and live stay apart. No account, wallet, or order id. */
export function closedTradeLearningBody(rows: readonly ClosedTradeOutcome[]): string | null {
  if (rows.length === 0) return null;
  const paper = rows.filter((row) => row.mode === "paper");
  const live = rows.filter((row) => row.mode !== "paper");
  const sum = (group: readonly ClosedTradeOutcome[]) => group.reduce((total, row) => total + (Number.isFinite(row.realisedUsd) ? row.realisedUsd : 0), 0);
  return `Closed trades observed. Paper count ${paper.length}, realised USD ${sum(paper).toFixed(2)}. Live count ${live.length}, realised USD ${sum(live).toFixed(2)}. This record does not place an order and does not change a gate.`;
}

export function cycleVerdictLearningBody(input: { readonly slotKey: string; readonly chiefPass: boolean; readonly cleared: number; readonly qcFailed: number }): string {
  return `Cycle ${input.slotKey}. Chief ${input.chiefPass ? "pass" : "no pass"}. Cleared ${input.cleared}. QC failed ${input.qcFailed}. This record does not place an order and does not change a gate.`;
}

/** Deterministic gates stay in code. A learning record is not a gate edit. */
export function learningGateProblem(record: { readonly changesGate: boolean }): string | null {
  if (record.changesGate) return "A learning record cannot change a deterministic gate.";
  return null;
}
