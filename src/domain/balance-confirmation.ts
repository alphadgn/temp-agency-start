export type BalanceSnapshot = { venue: "kraken" | "robinhood" | "kalshi"; totalUsd: number | null; availableUsd: number | null; complete: boolean; readAtMs: number | null; note: string };
export function balanceConfirmationProblem(b: BalanceSnapshot, now: number): string | null {
  if (!b.complete || b.totalUsd === null || b.availableUsd === null || !Number.isFinite(b.totalUsd) || !Number.isFinite(b.availableUsd)) return "The real balance is unknown or incomplete. Refresh before confirming.";
  if (b.readAtMs === null || b.readAtMs > now || now - b.readAtMs > 300_000) return "The balance read is over five minutes old. Refresh before confirming.";
  return null;
}