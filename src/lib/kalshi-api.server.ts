import { importKalshiKey, kalshiHeaders, type KalshiSigner } from "@/lib/kalshi-sign";

/**
 * Kalshi transport. Read-only calls only: balance, perps access, perps
 * balance and the funding estimate. There is no order, transfer or withdrawal
 * call in this file. Hosts and paths from docs.kalshi.com.
 */

const EVENT_BASE = "https://api.elections.kalshi.com";
const PERPS_BASE = "https://external-api.kalshi.com";
const PREFIX = "/trade-api/v2";

export interface KalshiKey {
  readonly keyId: string;
  readonly pem: string;
}

async function signerOf(key: KalshiKey): Promise<KalshiSigner> {
  const s = await importKalshiKey(key.pem);
  if (!s) throw new Error("The stored Kalshi private key could not be read.");
  return s;
}

async function get(base: string, path: string, key: KalshiKey | null): Promise<unknown> {
  const full = `${PREFIX}${path}`;
  const headers: Record<string, string> = { accept: "application/json" };
  if (key) Object.assign(headers, await kalshiHeaders(await signerOf(key), key.keyId, "GET", full, Date.now()));
  const res = await fetch(`${base}${full}`, { headers });
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 200);
    try {
      const j = JSON.parse(text) as { error?: { message?: string }; message?: string };
      msg = j.error?.message ?? j.message ?? msg;
    } catch {
      // keep the raw text
    }
    throw new Error(`Kalshi ${res.status}: ${msg}`);
  }
  return text ? JSON.parse(text) : {};
}

const dollars = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Event-contract balance, USD. */
export async function kalshiBalance(key: KalshiKey): Promise<{ balanceUsd: number; portfolioUsd: number | null }> {
  const r = (await get(EVENT_BASE, "/portfolio/balance", key)) as { balance?: number; portfolio_value?: number };
  if (typeof r.balance !== "number") throw new Error("Kalshi returned no balance.");
  return { balanceUsd: r.balance / 100, portfolioUsd: typeof r.portfolio_value === "number" ? r.portfolio_value / 100 : null };
}

/** Whether perps (margin) trading is enabled for this account. null = Kalshi did not say. */
export async function kalshiPerpsEnabled(key: KalshiKey): Promise<boolean | null> {
  try {
    const r = (await get(PERPS_BASE, "/margin/enabled", key)) as { enabled?: boolean };
    return typeof r.enabled === "boolean" ? r.enabled : null;
  } catch {
    return null;
  }
}

/** Perps equity and available balance across subaccounts, USD. */
export async function kalshiPerpsBalance(key: KalshiKey): Promise<{ equityUsd: number | null; availableUsd: number | null } | null> {
  try {
    const r = (await get(PERPS_BASE, "/margin/balance?compute_available_balance=true", key)) as {
      subaccount_balances?: { account_equity?: string; available_balance?: string }[];
    };
    const rows = r.subaccount_balances ?? [];
    const sum = (f: "account_equity" | "available_balance") =>
      rows.reduce<number | null>((s, b) => {
        const v = dollars(b[f]);
        return v === null ? s : (s ?? 0) + v;
      }, null);
    return { equityUsd: sum("account_equity"), availableUsd: sum("available_balance") };
  } catch {
    return null;
  }
}

/** The in-progress funding period's estimated rate for a perps market, % per period. null = unknown. */
export async function kalshiFundingEstimatePct(ticker: string): Promise<number | null> {
  try {
    const r = (await get(PERPS_BASE, `/margin/funding_rates/estimate?ticker=${encodeURIComponent(ticker)}`, null)) as { funding_rate?: string };
    const v = dollars(r.funding_rate);
    return v === null ? null : v * 100;
  } catch {
    return null;
  }
}
