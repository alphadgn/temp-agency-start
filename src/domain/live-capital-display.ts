import type { LiveProviderChoice } from "@/domain/live-sections";

/** Shown wherever a venue balance was not read. A known zero stays $0.00. */
export const UNLOADED_BALANCE = "Not loaded";

/**
 * A balance the venue actually reported, including zero.
 * Null and any non-finite value are unread and never become $0.00.
 */
export function formatLoadedUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return UNLOADED_BALANCE;
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export interface LiveCapitalBalances {
  readonly krakenTotalUsd: number | null;
  readonly krakenFreeCashUsd: number | null;
  /** Robinhood account total from the venue read. Null until that read exists. */
  readonly robinhoodTotalUsd: number | null;
  /** Robinhood buying power from the venue read. Null until that read exists. */
  readonly robinhoodFreeCashUsd: number | null;
}

export interface LiveCapitalFigures {
  readonly accountBalance: string;
  readonly buyingPower: string;
  readonly krakenFreeCash: string;
}

/**
 * Capital figures on Live Trading Settings.
 * Kraken uses its total and free cash. Robinhood uses the balance read
 * (total and buying power). An unread figure is "Not loaded", never $0.00.
 */
export function liveCapitalFigures(provider: LiveProviderChoice, balances: LiveCapitalBalances): LiveCapitalFigures {
  const onKraken = provider === "kraken";
  return {
    accountBalance: formatLoadedUsd(onKraken ? balances.krakenTotalUsd : balances.robinhoodTotalUsd),
    buyingPower: formatLoadedUsd(onKraken ? balances.krakenFreeCashUsd : balances.robinhoodFreeCashUsd),
    krakenFreeCash: formatLoadedUsd(balances.krakenFreeCashUsd),
  };
}
