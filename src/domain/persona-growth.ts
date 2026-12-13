/**
 * Persona benchmarks A1–A9. Evidence counts only. No pass mark, weight, or
 * score is set. This is separate from the trade promotion benchmark and does
 * not count or place a trade.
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

const DAY = 24 * 60 * 60 * 1000;

export const GROWTH_WINDOWS = [
  { id: "7d", label: "7 days", ms: 7 * DAY },
  { id: "30d", label: "30 days", ms: 30 * DAY },
  { id: "6m", label: "6 months", ms: 183 * DAY },
  { id: "1y", label: "1 year", ms: 365 * DAY },
] as const;

export interface PersonaEvidence {
  readonly axis: PersonaAxisId;
  readonly at: string;
  readonly supported: boolean;
}

export interface AxisCount {
  readonly id: PersonaAxisId;
  readonly title: string;
  readonly evidence: number;
  readonly supported: number;
  readonly contradicted: number;
  readonly score: null;
  readonly passMark: null;
}

export interface GrowthWindow {
  readonly id: (typeof GROWTH_WINDOWS)[number]["id"];
  readonly label: string;
  readonly from: string;
  readonly to: string;
  readonly axes: readonly AxisCount[];
}

/** Counts real evidence inside each window. A score is never produced. */
export function growthChart(now: number, evidence: readonly PersonaEvidence[]): readonly GrowthWindow[] {
  return GROWTH_WINDOWS.map((window) => {
    const from = now - window.ms;
    return {
      id: window.id,
      label: window.label,
      from: new Date(from).toISOString(),
      to: new Date(now).toISOString(),
      axes: PERSONA_AXES.map((axis) => {
        const rows = evidence.filter((item) => {
          const at = Date.parse(item.at);
          return item.axis === axis.id && Number.isFinite(at) && at >= from && at <= now;
        });
        const supported = rows.filter((item) => item.supported).length;
        return {
          id: axis.id,
          title: axis.title,
          evidence: rows.length,
          supported,
          contradicted: rows.length - supported,
          score: null,
          passMark: null,
        };
      }),
    };
  });
}
