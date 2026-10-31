import type { ParamSpec } from "./strategy-params";

/**
 * The guided "Edit settings" flow: Entry signal -> Size & caps -> Exits ->
 * Order type -> Optional filters -> Review & save. Every setting appears in
 * exactly one step; nothing is removed, only arranged. Pure.
 */

export type WizardStepId = "signal" | "caps" | "exit" | "order" | "optional" | "review";

export const WIZARD_STEP_LABEL: Record<WizardStepId, string> = {
  signal: "Entry signal",
  caps: "Size & caps",
  exit: "Exits (stop / trailing / take-profit)",
  order: "Order type",
  optional: "Optional filters",
  review: "Review & save",
};

const ORDER_KEYS = new Set(["entry_order_type", "cancel_after_bars", "take_profit_post_only"]);

/** Optional = may be left blank or has an "off" value. Those sit under Advanced. */
export function isOptionalSpec(s: ParamSpec): boolean {
  return s.blank !== undefined || s.off !== undefined;
}

export function stepOf(s: ParamSpec): WizardStepId {
  if (ORDER_KEYS.has(s.key)) return "order";
  // Exits (stop, trailing, take-profit, max hold) stay together, optional or not.
  if (s.section === "exit") return "exit";
  if (isOptionalSpec(s)) return "optional";
  return s.section;
}

export interface WizardStep {
  readonly id: WizardStepId;
  readonly label: string;
  readonly specs: readonly ParamSpec[];
}

/** Steps with at least one setting, in order, ending with Review & save. */
export function wizardSteps(specs: readonly ParamSpec[]): WizardStep[] {
  const order: WizardStepId[] = ["signal", "caps", "exit", "order", "optional"];
  const steps: WizardStep[] = [];
  for (const id of order) {
    const list = specs.filter((s) => stepOf(s) === id);
    if (list.length > 0) steps.push({ id, label: WIZARD_STEP_LABEL[id], specs: list });
  }
  steps.push({ id: "review", label: WIZARD_STEP_LABEL.review, specs: [] });
  return steps;
}

export type DraftValue = string | boolean | string[];

/** Why a required answer is not acceptable yet, or null. */
export function fieldProblem(s: ParamSpec, v: DraftValue | undefined): string | null {
  if (s.kind === "multi") return Array.isArray(v) && v.length > 0 ? null : `${s.label}: pick at least one`;
  if (s.kind !== "number") return null;
  const text = typeof v === "string" ? v.trim() : "";
  if (text === "") return s.blank !== undefined ? null : `${s.label}: required`;
  const n = Number(text);
  if (!Number.isFinite(n)) return `${s.label}: not a number`;
  if (s.integer && !Number.isInteger(n)) return `${s.label}: a whole number`;
  if (s.min !== undefined && n < s.min) return `${s.label}: at least ${s.min}`;
  if (s.max !== undefined && n > s.max) return `${s.label}: at most ${s.max}`;
  return null;
}

/** Every problem on a step; the flow moves on only when this is empty. */
export function stepProblems(step: WizardStep, draft: Record<string, DraftValue>): string[] {
  return step.specs.map((s) => fieldProblem(s, draft[s.key])).filter((x): x is string => x !== null);
}

/** Changed settings for the review step. */
export function changedFields(specs: readonly ParamSpec[], before: Record<string, DraftValue>, after: Record<string, DraftValue>): { label: string; from: string; to: string }[] {
  const show = (v: DraftValue | undefined) => (Array.isArray(v) ? v.join(", ") || "none" : typeof v === "boolean" ? (v ? "on" : "off") : v === undefined || v === "" ? "blank" : v);
  return specs
    .filter((s) => JSON.stringify(before[s.key]) !== JSON.stringify(after[s.key]))
    .map((s) => ({ label: s.label, from: show(before[s.key]), to: show(after[s.key]) }));
}
