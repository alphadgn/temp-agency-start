import type { BalanceSnapshot } from "@/domain/balance-confirmation";
export async function holderBalance(userId: string, venue: BalanceSnapshot["venue"]): Promise<BalanceSnapshot> {
  const unavailable = (note: string): BalanceSnapshot => ({ venue, totalUsd: null, availableUsd: null, complete: false, readAtMs: null, note });
  try {
    if (venue === "kraken") {
      const { loadKraken } = await import("@/lib/kraken-credentials.server");
      const stored = await loadKraken(userId);
      if (!stored?.key) return unavailable("Kraken is not connected.");
      const { readKrakenBook } = await import("@/lib/kraken-book.server");
      const book = await readKrakenBook(stored.key);
      if (!book.ok) return unavailable("Kraken could not provide a usable balance.");
      return { venue, totalUsd: book.totalUsd, availableUsd: book.freeCashUsd, complete: book.complete && !book.staleNote, readAtMs: book.readAtMs ?? null, note: book.staleNote ?? "Kraken BalanceEx and current venue prices" };
    }
    if (venue === "robinhood") {
      const { loadRobinhood } = await import("@/lib/robinhood-credentials.server");
      if (!(await loadRobinhood(userId))?.key) return unavailable("Robinhood is not connected.");
      const { robinhoodAdapter } = await import("@/lib/robinhood.server");
      const b = await robinhoodAdapter.balance(userId);
      return { venue, totalUsd: b.totalUsd, availableUsd: b.cashUsd, complete: b.complete, readAtMs: Date.now(), note: "Robinhood account and holdings" };
    }
    const { loadKalshi } = await import("@/lib/kalshi-credentials.server");
    const stored = await loadKalshi(userId);
    if (!stored) return unavailable("Kalshi is not connected.");
    const { kalshiBalance } = await import("@/lib/kalshi-api.server");
    const b = await kalshiBalance(stored.key);
    return { venue, totalUsd: b.portfolioUsd === null ? null : b.balanceUsd + b.portfolioUsd, availableUsd: b.balanceUsd, complete: b.portfolioUsd !== null, readAtMs: Date.now(), note: "Kalshi portfolio balance" };
  } catch { return unavailable("The venue balance could not be read. No trading settings were changed."); }
}