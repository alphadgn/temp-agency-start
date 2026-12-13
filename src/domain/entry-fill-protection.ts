/** Partial live Kraken fills must not wait for the rest of the buy to fill. */
export function canProtectEntryFill(input: { mode: string; venue: string; state: string; filledQty: number; hedge: boolean }): boolean {
  if (!Number.isFinite(input.filledQty) || input.filledQty <= 0) return false;
  if (input.state === "filled") return true;
  if (input.mode === "live" && input.venue === "kraken") return true;
  return input.hedge && input.state === "resting";
}
