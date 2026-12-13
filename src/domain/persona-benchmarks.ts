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
  readonly closedTradeSeen: boolean;
}

/**
 * One evidence row per event that actually happened. Axis order is A1–A9.
 * A cycle that did not run writes nothing for that axis. No scores.
 */
export function personaEvidenceFromCycle(events: CycleEvidenceInput, at: string): PersonaEvidence[] {
  const rows: PersonaEvidence[] = [];
  if (events.closedTradeSeen) rows.push({ axis: "A1", at });
  if (events.setupCleared) rows.push({ axis: "A2", at });
  if (events.sizingApplied) rows.push({ axis: "A3", at });
  if (events.chiefPassed) rows.push({ axis: "A4", at });
  if (events.onTime) rows.push({ axis: "A5", at });
  if (events.factRan) rows.push({ axis: "A6", at });
  if (events.researchRan) rows.push({ axis: "A7", at });
  if (events.analystReviewed) rows.push({ axis: "A8", at });
  if (events.qcRan) rows.push({ axis: "A9", at });
  return rows;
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
