/**
 * Persona benchmarks A1–A9. Evidence counts only. No pass marks, weights,
 * or scores. Separate from the trade promotion benchmark. Nothing here
 * places an order or grants a title.
 */

export const PERSONA_AXES = [
  { id: "A1", title: "Call accuracy" },
  { id: "A2", title: "Complete setup standard" },
  { id: "A3", title: "Position sizing" },
  { id: "A4", title: "Supervisory review" },
  { id: "A5", title: "Timeliness versus quality" },
  { id: "A6", title: "Verification, sourcing, and records" },
  { id: "A7", title: "Idea generation" },
  { id: "A8", title: "Desk feedback adaptation" },
  { id: "A9", title: "Independence and ethics gate" },
] as const;

export type PersonaAxisId = (typeof PERSONA_AXES)[number]["id"];

export const PERSONA_WINDOWS = [
  { id: "7d", label: "7 days", ms: 7 * 24 * 60 * 60 * 1000 },
  { id: "30d", label: "30 days", ms: 30 * 24 * 60 * 60 * 1000 },
  { id: "6m", label: "6 months", ms: 183 * 24 * 60 * 60 * 1000 },
  { id: "1y", label: "1 year", ms: 365 * 24 * 60 * 60 * 1000 },
] as const;

export interface PersonaEvidence {
  readonly axis: PersonaAxisId;
  readonly at: string;
  /** Stable identity for one real event. Inserts dedupe on axis plus this key. */
  readonly eventKey?: string;
  readonly note?: string;
}

export interface PersonaGrowth {
  readonly scores: null;
  readonly passMarks: null;
  readonly weights: null;
  readonly selfScoring: false;
  readonly windows: readonly {
    readonly id: (typeof PERSONA_WINDOWS)[number]["id"];
    readonly label: string;
    readonly counts: Readonly<Record<PersonaAxisId, number>>;
  }[];
}

const EMPTY_COUNTS = Object.fromEntries(PERSONA_AXES.map((axis) => [axis.id, 0])) as Record<PersonaAxisId, number>;

export interface CycleEvidenceInput {
  readonly researchRan: boolean;
  readonly setupCleared: boolean;
  readonly sizingApplied: boolean;
  readonly chiefPassed: boolean;
  readonly onTime: boolean;
  readonly factRan: boolean;
  readonly analystReviewed: boolean;
  readonly qcRan: boolean;
  /** Identifiers of trades that closed during this cycle. History outside the cycle is not evidence. */
  readonly closedTradeIds: readonly string[];
}

/** Trades closed during the bell lead and the scan, up to `at`. Older closes are not this cycle's evidence. */
export function closedTradeIdsInWindow(
  trades: readonly { readonly id: string; readonly closedAt: string }[],
  slotKey: string,
  at: string,
): string[] {
  const bell = Date.parse(slotKey.slice(slotKey.indexOf("@") + 1));
  const end = Date.parse(at);
  if (!Number.isFinite(bell) || !Number.isFinite(end)) return [];
  const start = bell - 10 * 60_000;
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const trade of trades) {
    const id = trade.id.trim();
    const closed = Date.parse(trade.closedAt);
    if (!id || seen.has(id) || !Number.isFinite(closed) || closed < start || closed > end) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/** Drop a repeated axis and event key. The first row is the one that counts. */
export function dedupePersonaEvidence(rows: readonly PersonaEvidence[]): PersonaEvidence[] {
  const seen = new Set<string>();
  const unique: PersonaEvidence[] = [];
  for (const row of rows) {
    const key = row.eventKey?.trim() ?? "";
    if (!key) continue;
    const id = `${row.axis}:${key}`;
    if (seen.has(id)) continue;
    seen.add(id);
    unique.push(row);
  }
  return unique;
}

/**
 * One evidence row per event that actually happened. Axis order is A1–A9.
 * A cycle that did not run writes nothing for that axis. No scores.
 * `slotKey` keeps one cycle's evidence distinct from the next.
 */
export function personaEvidenceFromCycle(events: CycleEvidenceInput, at: string, slotKey: string): PersonaEvidence[] {
  const rows: PersonaEvidence[] = [];
  const mark = (axis: PersonaAxisId, happened: boolean) => {
    if (happened) rows.push({ axis, at, eventKey: `${slotKey}:${axis}` });
  };
  for (const id of events.closedTradeIds) {
    const key = id.trim();
    if (!key) continue;
    rows.push({ axis: "A1", at, eventKey: `closed:${key}`, note: `Closed trade ${key}` });
  }
  mark("A2", events.setupCleared);
  mark("A3", events.sizingApplied);
  mark("A4", events.chiefPassed);
  mark("A5", events.onTime);
  mark("A6", events.factRan);
  mark("A7", events.researchRan);
  mark("A8", events.analystReviewed);
  mark("A9", events.qcRan);
  return dedupePersonaEvidence(rows);
}

/** Counts of stored evidence. A score on the input is ignored. */
export function buildPersonaGrowth(evidence: readonly PersonaEvidence[], now: number): PersonaGrowth {
  return {
    scores: null,
    passMarks: null,
    weights: null,
    selfScoring: false,
    windows: PERSONA_WINDOWS.map((window) => {
      const counts = { ...EMPTY_COUNTS };
      for (const row of evidence) {
        const at = Date.parse(row.at);
        if (!Number.isFinite(at) || at > now || now - at > window.ms) continue;
        if (!(row.axis in counts)) continue;
        counts[row.axis] += 1;
      }
      return { id: window.id, label: window.label, counts };
    }),
  };
}
