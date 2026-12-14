/** Pure reference for the V14 trigger's exact-once credit. Never used to credit live funds. */
export function paperCloseCredit(input: {
  pool: "paper" | "live"; previouslyClosed: boolean; closing: boolean;
  quantity: number; exitPrice: number | null; exitFee: number | null;
}): number | null {
  if (input.pool !== "paper" || input.previouslyClosed || !input.closing || input.exitPrice === null) return 0;
  if (!Number.isFinite(input.quantity) || input.quantity <= 0 || !Number.isFinite(input.exitPrice) || input.exitPrice <= 0 ||
    input.exitFee === null || !Number.isFinite(input.exitFee) || input.exitFee < 0) return null;
  return input.quantity * input.exitPrice - input.exitFee;
}
