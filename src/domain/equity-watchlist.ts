/**
 * The 10 US stocks and ETFs the Intern pulls from Robinhood's public market
 * data (owner choice 2026-12-14). A list of symbols to read, nothing more:
 * being listed never makes a symbol tradable or arms anything.
 */
export interface EquityWatch {
  readonly symbol: string;
  readonly name: string;
  readonly kind: "etf" | "stock";
}

export const ROBINHOOD_WATCHLIST: readonly EquityWatch[] = [
  { symbol: "SPY", name: "SPDR S&P 500 ETF", kind: "etf" },
  { symbol: "QQQ", name: "Invesco QQQ ETF", kind: "etf" },
  { symbol: "NVDA", name: "NVIDIA", kind: "stock" },
  { symbol: "AAPL", name: "Apple", kind: "stock" },
  { symbol: "TSLA", name: "Tesla", kind: "stock" },
  { symbol: "MSFT", name: "Microsoft", kind: "stock" },
  { symbol: "AMZN", name: "Amazon", kind: "stock" },
  { symbol: "GOOGL", name: "Alphabet", kind: "stock" },
  { symbol: "META", name: "Meta Platforms", kind: "stock" },
  { symbol: "AMD", name: "Advanced Micro Devices", kind: "stock" },
];

/** The baseline the other nine are compared with. */
export const EQUITY_BASELINE = "SPY";
