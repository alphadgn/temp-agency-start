/**
 * Who may read NFA trade signal data. Pure.
 * Owner rule 2026-12-13: any signed-in user holding at least one TEMP.
 * A holdings read that failed is never treated as a holder (fails closed).
 */
export type SignalAccess = "allowed" | "not_holder" | "unreadable";

export const SIGNALS_PATH = "/strategy/signals";
export const SIGNALS_LABEL = "NFA trade signal data";
export const SIGNALS_MIN_TEMPS = 1;

export function signalAccess(input: { readonly held: number | null; readonly unreadable: boolean }): SignalAccess {
  if (input.unreadable || input.held === null) return "unreadable";
  return input.held >= SIGNALS_MIN_TEMPS ? "allowed" : "not_holder";
}
