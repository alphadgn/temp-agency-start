/**
 * Think Tank confluence filters. Default on for a new strategy and for every
 * review. Each one adds weight. None of them is a gate: a missing feed is
 * n/a and drops out of the score. An armed strategy keeps its saved set
 * until the holder confirms this one.
 */

import { SIGNALS, signalSpec, type SignalReading, type SignalReadings } from "@/domain/signals";

export const DEFAULT_ON_FILTER_IDS = [
  "funding_z",
  "basis_bps",
  "oi_long_liquidation",
  "liquidation_cascade",
  "analogue_p_tp",
  "analogue_p_up",
  "flow_imbalance",
  "cvd",
  "cvd_divergence",
  "large_print_share",
  "rvol",
  "vwap_distance",
  "bollinger_z",
  "bollinger_squeeze",
  "fibonacci_distance_pct",
  "ichimoku_cloud_position",
  "macd_hist",
  "rv_regime",
  "gex",
  "gamma_flip_distance",
  "max_pain_distance",
  "put_call",
  "iv_rv",
  "wash_pump_guard",
  "spoof_guard",
] as const;

export type ConfluenceFilterId = (typeof DEFAULT_ON_FILTER_IDS)[number];
const DEFAULT_SET = new Set<string>(DEFAULT_ON_FILTER_IDS);

export type FilterState = "pass" | "fail" | "na";

export interface FilterScore {
  readonly id: string;
  readonly label: string;
  readonly state: FilterState;
  readonly weight: number;
  readonly detail: string;
}

export interface ConfluenceScore {
  readonly rows: readonly FilterScore[];
  readonly included: number;
  readonly excluded: number;
  /** Mean weight of the rows that had data. Null when every row is n/a. */
  readonly score: number | null;
  /** Always false. These rows never stop a trade. */
  readonly blocks: false;
}

export function isDefaultOnFilter(id: string): boolean {
  return DEFAULT_SET.has(id);
}

/** The review always scores the full default set, whatever a strategy has saved. */
export function thinkTankFilterIds(): readonly string[] {
  return DEFAULT_ON_FILTER_IDS;
}

export function readConfluenceChoice(params: unknown): { adopted: false } | { adopted: true; ids: readonly string[] } {
  if (!params || typeof params !== "object") return { adopted: false };
  const raw = (params as { confluence_filters?: unknown }).confluence_filters;
  if (!Array.isArray(raw)) return { adopted: false };
  const ids = raw.filter((id): id is string => typeof id === "string" && DEFAULT_SET.has(id));
  return { adopted: true, ids: DEFAULT_ON_FILTER_IDS.filter((id) => ids.includes(id)) };
}

/**
 * New and unarmed strategies show the full set. An armed strategy with no
 * saved choice stays on its previous filters until the holder confirms.
 * An explicit empty list is the holder switching every filter off.
 */
export function confluenceFiltersFor(input: { readonly armed: boolean; readonly params: unknown }): readonly string[] {
  const choice = readConfluenceChoice(input.params);
  if (choice.adopted) return choice.ids;
  if (input.armed) return [];
  return DEFAULT_ON_FILTER_IDS;
}

export function withConfluenceDefaults<T extends Record<string, unknown>>(params: T): T & { confluence_filters: string[] } {
  return { ...params, confluence_filters: [...DEFAULT_ON_FILTER_IDS] };
}

export function scoreConfluenceFilter(id: string, reading: SignalReading | undefined): FilterScore {
  const spec = signalSpec(id);
  const label = spec?.label ?? id;
  if (!spec || !isDefaultOnFilter(id)) return { id, label, state: "na", weight: 0, detail: "not in the confluence set" };
  if (!reading || reading.value === null || !Number.isFinite(reading.value)) {
    return { id, label, state: "na", weight: 0, detail: reading?.note ?? "no data for this pair" };
  }
  if (spec.kind === "blocker") {
    const flagged = reading.value >= 1;
    return { id, label, state: flagged ? "fail" : "pass", weight: flagged ? -1 : 1, detail: flagged ? "flagged, weight against, not a gate" : "clear" };
  }
  const ok = spec.defaultOp === "gte" ? reading.value >= spec.defaultValue : reading.value <= spec.defaultValue;
  const cmp = spec.defaultOp === "gte" ? "≥" : "≤";
  return {
    id,
    label,
    state: ok ? "pass" : "fail",
    weight: ok ? 1 : -1,
    detail: `${Math.round(reading.value * 100) / 100} ${ok ? cmp : spec.defaultOp === "gte" ? "<" : ">"} ${spec.defaultValue}`,
  };
}

/** n/a rows are excluded. The score never becomes a block. */
export function scoreConfluenceSet(ids: readonly string[], readings: SignalReadings | undefined): ConfluenceScore {
  const unique = DEFAULT_ON_FILTER_IDS.filter((id) => ids.includes(id));
  const rows = unique.map((id) => scoreConfluenceFilter(id, readings?.[id]));
  const includedRows = rows.filter((row) => row.state !== "na");
  const included = includedRows.length;
  const excluded = rows.length - included;
  const score = included === 0 ? null : includedRows.reduce((sum, row) => sum + row.weight, 0) / included;
  return { rows, included, excluded, score, blocks: false };
}

/** Every default-on id exists in the signal registry. */
export function defaultOnFiltersRegistered(): boolean {
  return DEFAULT_ON_FILTER_IDS.every((id) => SIGNALS.some((spec) => spec.id === id));
}
