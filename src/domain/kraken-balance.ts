/**
 * Kraken balance normalisation. Pure: no I/O.
 *
 * Kraken reports one asset under several codes: XXBT and XBT, ZUSD and USD,
 * and earn/hold variants such as USD.F, XBT.S, ETH.M or ZUSD.HOLD. They are the
 * same money, so they are merged under one tidy code before anything is shown
 * or spent.
 */

export interface RawBalanceEntry {
  readonly balance: number;
  /** Amount Kraken has reserved for open orders. Not spendable. */
  readonly holdTrade: number;
}

export interface MergedBalance {
  readonly asset: string;
  readonly balance: number;
  readonly holdTrade: number;
  readonly free: number;
}

/** Stablecoins and dollars that count as US-dollar cash, one for one. */
export const USD_CASH = ["USD", "USDC", "USDT"] as const;
/** Fiat that counts as cash once converted at the Kraken ticker. */
export const FX_CASH = ["EUR", "GBP", "CAD"] as const;

const ALIASES: Record<string, string> = { XBT: "XBT", BTC: "XBT", XDG: "XDG", DOGE: "XDG" };

export function tidyAsset(code: string): string {
  let base = code.toUpperCase().trim();
  base = base.replace(/\.(HOLD|F|S|M|P|B)$/i, "");
  if (base.length === 4 && (base.startsWith("X") || base.startsWith("Z"))) base = base.slice(1);
  return ALIASES[base] ?? base;
}

export function isUsdCash(asset: string): boolean {
  return (USD_CASH as readonly string[]).includes(asset);
}

export function isFxCash(asset: string): boolean {
  return (FX_CASH as readonly string[]).includes(asset);
}

/** Parse either a BalanceEx answer or a plain Balance answer. */
export function parseBalanceAnswer(raw: unknown): Record<string, RawBalanceEntry> {
  const out: Record<string, RawBalanceEntry> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [code, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "string" || typeof value === "number") {
      const n = Number(value);
      if (Number.isFinite(n)) out[code] = { balance: n, holdTrade: 0 };
      continue;
    }
    if (value && typeof value === "object") {
      const v = value as { balance?: unknown; hold_trade?: unknown };
      const b = Number(v.balance);
      const h = Number(v.hold_trade ?? 0);
      if (Number.isFinite(b)) out[code] = { balance: b, holdTrade: Number.isFinite(h) ? h : 0 };
    }
  }
  return out;
}

const DUST = 1e-9;

export function mergeBalances(raw: Record<string, RawBalanceEntry>): MergedBalance[] {
  const merged = new Map<string, { balance: number; holdTrade: number }>();
  for (const [code, entry] of Object.entries(raw)) {
    const asset = tidyAsset(code);
    const cur = merged.get(asset) ?? { balance: 0, holdTrade: 0 };
    cur.balance += entry.balance;
    cur.holdTrade += entry.holdTrade;
    merged.set(asset, cur);
  }
  const out: MergedBalance[] = [];
  for (const [asset, v] of merged) {
    if (Math.abs(v.balance) <= DUST) continue;
    out.push({ asset, balance: v.balance, holdTrade: v.holdTrade, free: Math.max(0, v.balance - v.holdTrade) });
  }
  return out;
}
