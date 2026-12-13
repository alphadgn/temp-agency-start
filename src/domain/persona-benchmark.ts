/**
 * Persona benchmarks A1–A9. Evidence counts only. No pass mark, weight, or
 * score is assigned here. This is separate from the trade promotion benchmark.
 * Closed-trade counting for promotion is unchanged.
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

const DAY_MS = 24 * 60 * 60 * 1000;

export const PERSONA_WINDOWS = [
  { id: "7d", label: "7 days", ms: 7 * DAY_MS },
  { id: "30d", label: "30 days", ms: 30 * DAY_MS },
  { id: "6m", label: "6 months", ms: 183 * DAY_MS },
  { id: "1y", label: "1 year", ms: 365 * DAY_MS },
] as const;

export type PersonaWindowId = (typeof PERSONA_WINDOWS)[number]["id"];

export interface PersonaEvidence {
  readonly axis: PersonaAxisId;
  readonly atMs: number;
  readonly source: "closed_trade" | "cycle_verdict";
}

export interface PersonaAxisView {
  readonly id: PersonaAxisId;
  readonly title: string;
  readonly evidenceCount: number;
  readonly score: null;
}

export interface PersonaWindowView {
  readonly id: PersonaWindowId;
  readonly label: string;
  readonly axes: readonly PersonaAxisView[];
}

export interface PersonaGrowthChart {
  readonly windows: readonly PersonaWindowView[];
  readonly passMarks: null;
  readonly weights: null;
  readonly separateFromPromotionBenchmark: true;
}

const AXIS_IDS = new Set<string>(PERSONA_AXES.map((axis) => axis.id));

export function personaEvidence(input: {
  readonly axis: string;
  readonly atMs: number;
  readonly source: string;
}): PersonaEvidence | null {
  if (!AXIS_IDS.has(input.axis)) return null;
  if (input.source !== "closed_trade" && input.source !== "cycle_verdict") return null;
  if (!Number.isFinite(input.atMs)) return null;
  return { axis: input.axis as PersonaAxisId, atMs: input.atMs, source: input.source };
}

/** Four windows together. A window with no evidence has a null score, not a zero grade. */
export function personaGrowthChart(evidence: readonly PersonaEvidence[], nowMs: number): PersonaGrowthChart {
  const windows = PERSONA_WINDOWS.map((window) => {
    const start = nowMs - window.ms;
    const axes = PERSONA_AXES.map((axis) => {
      const evidenceCount = evidence.filter(
        (row) => row.axis === axis.id && row.atMs >= start && row.atMs <= nowMs,
      ).length;
      return { id: axis.id, title: axis.title, evidenceCount, score: null as null };
    });
    return { id: window.id, label: window.label, axes };
  });
  return { windows, passMarks: null, weights: null, separateFromPromotionBenchmark: true };
}
