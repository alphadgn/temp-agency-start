import { importKalshiKey, kalshiHeaders, type KalshiSigner } from "@/lib/kalshi-sign";

/**
 * Kalshi transport. Reads (balance, perps access, perps balance, funding
 * estimate, resting orders) and cancels only: the kill switch's cancel of
 * resting orders. There is no order-creating, transfer or withdrawal call in
 * this file. Hosts and paths from docs.kalshi.com.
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

/* ------------------------------------------------------- kill switch: cancel */

async function send(base: string, method: "GET" | "DELETE", path: string, key: KalshiKey, body?: unknown): Promise<{ status: number; json: unknown; error: string | null }> {
  const full = `${PREFIX}${path}`;
  const headers: Record<string, string> = { accept: "application/json" };
  Object.assign(headers, await kalshiHeaders(await signerOf(key), key.keyId, method, full, Date.now()));
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${base}${full}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(12_000) });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const j = json as { error?: { message?: string }; message?: string } | null;
    return { status: res.status, json, error: `Kalshi ${res.status}: ${j?.error?.message ?? j?.message ?? text.slice(0, 200)}` };
  }
  return { status: res.status, json, error: null };
}

/**
 * Resting orders. Event contracts: GET /portfolio/orders?status=resting.
 * Perps: GET /margin/orders (status values are endpoint-specific, so resting is
 * decided by remaining count when the filter is refused). Paged by cursor.
 */
export async function kalshiRestingOrders(key: KalshiKey, book: "event" | "perps"): Promise<import("@/domain/venue-stop").KalshiOrderRow[]> {
  const { parseKalshiOrders } = await import("@/domain/venue-stop");
  const base = book === "event" ? EVENT_BASE : PERPS_BASE;
  const root = book === "event" ? "/portfolio/orders?status=resting&limit=200" : "/margin/orders?status=resting";
  const out: import("@/domain/venue-stop").KalshiOrderRow[] = [];
  let cursor: string | null = null;
  let path = root;
  for (let page = 0; page < 10; page++) {
    const q: string = cursor ? `${path}&cursor=${encodeURIComponent(cursor)}` : path;
    const r = await send(base, "GET", q, key);
    if (r.error) {
      if (book === "perps" && r.status === 400 && path === root && page === 0) {
        path = "/margin/orders?limit=1000";
        page = -1;
        continue;
      }
      throw new Error(r.error);
    }
    const parsed = parseKalshiOrders(r.json);
    out.push(...parsed.rows);
    cursor = parsed.cursor;
    if (!cursor) break;
  }
  return out;
}

/** Event contracts: DELETE /portfolio/events/orders/batched (Batch Cancel Orders V2), auto-routed by market_ticker. */
export async function kalshiCancelEventOrders(key: KalshiKey, orders: readonly { id: string; ticker: string }[]): Promise<import("@/domain/venue-stop").CancelOutcome[]> {
  const { parseKalshiBatchCancel } = await import("@/domain/venue-stop");
  const out: import("@/domain/venue-stop").CancelOutcome[] = [];
  for (let i = 0; i < orders.length; i += 20) {
    const chunk = orders.slice(i, i + 20);
    const r = await send(EVENT_BASE, "DELETE", "/portfolio/events/orders/batched", key, {
      orders: chunk.map((o) => ({ order_id: o.id, market_ticker: o.ticker })),
    });
    if (r.error) out.push(...chunk.map((o) => ({ id: o.id, ok: false, error: r.error })));
    else out.push(...parseKalshiBatchCancel(r.json, chunk.map((o) => o.id)));
  }
  return out;
}

/** Perps: DELETE /margin/orders/{order_id} (Cancel Order). There is no documented perps batch cancel. */
export async function kalshiCancelPerpsOrder(key: KalshiKey, id: string): Promise<import("@/domain/venue-stop").CancelOutcome> {
  const { kalshiCancelAccepted } = await import("@/domain/venue-stop");
  const r = await send(PERPS_BASE, "DELETE", `/margin/orders/${encodeURIComponent(id)}`, key);
  if (r.error) return { id, ok: false, error: r.error };
  return kalshiCancelAccepted(r.json, id) ? { id, ok: true } : { id, ok: false, error: "Kalshi did not confirm the cancel" };
}
