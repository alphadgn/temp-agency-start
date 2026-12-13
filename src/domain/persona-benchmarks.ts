/**
 * Persona benchmarks A1–A9. Adopted 2026-12-12. No pass mark, weight, or
 * score is set here. A window shows how many real evidence rows fall inside
 * it. This is separate from the trade promotion benchmark. Nothing here
 * places a trade or counts an open trade.
 */

export const PERSONA_ADOPTED_ON = "2026-12-12";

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
  { id: "7d", title: "7 days", ms: 7 * 24 * 60 * 60 * 1000 },
  { id: "30d", title: "30 days", ms: 30 * 24 * 60 * 60 * 1000 },
  { id: "6m", title: "6 months", ms: 183 * 24 * 60 * 60 * 1000 },
  { id: "1y", title: "1 year", ms: 365 * 24 * 60 * 60 * 1000 },
] as const;

export type PersonaWindowId = (typeof PERSONA_WINDOWS)[number]["id"];

export const PERSONA_SOURCES = ["closed_trade", "cycle_verdict"] as const;
export type PersonaSource = (typeof PERSONA_SOURCES)[number];

export interface PersonaEvidence {
  readonly axis: PersonaAxisId;
  readonly source: PersonaSource;
  readonly observedAt: string;
}

export interface PersonaAxisWindow {
  readonly id: PersonaAxisId;
  readonly title: string;
  readonly evidence: number;
  /** No score is assigned. Thresholds come from the record as it builds. */
  readonly score: null;
}

export interface PersonaWindow {
  readonly id: PersonaWindowId;
  readonly title: string;
  readonly axes: readonly PersonaAxisWindow[];
}

export interface PersonaGrowth {
  readonly adoptedOn: string;
  readonly separateFromPromotionBenchmark: true;
  readonly passMark: null;
  readonly weight: null;
  readonly selfScoring: false;
  readonly windows: readonly PersonaWindow[];
}

const AXIS_IDS = new Set<string>(PERSONA_AXES.map((axis) => axis.id));

export function personaEvidenceRow(input: {
  readonly axis: string;
  readonly source: string;
  readonly observedAt: string;
}): PersonaEvidence | null {
  if (!AXIS_IDS.has(input.axis)) return null;
  if (input.source !== "closed_trade" && input.source !== "cycle_verdict") return null;
  if (Number.isNaN(Date.parse(input.observedAt))) return null;
  return {
    axis: input.axis as PersonaAxisId,
    source: input.source,
    observedAt: new Date(input.observedAt).toISOString(),
  };
}

/** Counts evidence inside each window. A row never contributes a score. */
export function buildPersonaGrowth(evidence: readonly PersonaEvidence[], now: number): PersonaGrowth {
  const windows = PERSONA_WINDOWS.map((window) => {
    const start = now - window.ms;
    const axes = PERSONA_AXES.map((axis) => {
      const count = evidence.filter((row) => {
        const at = Date.parse(row.observedAt);
        return row.axis === axis.id && Number.isFinite(at) && at >= start && at <= now;
      }).length;
      return { id: axis.id, title: axis.title, evidence: count, score: null as null };
    });
    return { id: window.id, title: window.title, axes };
  });
  return {
    adoptedOn: PERSONA_ADOPTED_ON,
    separateFromPromotionBenchmark: true,
    passMark: null,
    weight: null,
    selfScoring: false,
    windows,
  };
}
