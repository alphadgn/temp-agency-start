/**
 * The kill switch's per-venue cancel run, pure parts. The server builds one
 * adapter per venue (Kraken, Kalshi, Robinhood, the prediction market) from the
 * holder's stored key; this file decides what is cancelled, what is kept and
 * how the result reads. It never sells, withdraws or transfers anything.
 *
 * Endpoint shapes are the documented ones:
 *  - Kraken OpenOrders / CancelOrder: docs.kraken.com/api-reference/account-data/get-open-orders,
 *    docs.kraken.com/api-reference/trading/cancel-order
 *  - Kalshi GetOrders, Batch Cancel Orders (V2), perps GET/DELETE /margin/orders:
 *    docs.kalshi.com/api-reference/orders/*, docs.kalshi.com/margin-rest/orders/*
 *  - Robinhood Get Crypto Orders / Cancel Open Crypto Order: docs.robinhood.com/crypto/trading/
 */

export type StopVenue = "kraken" | "kalshi" | "robinhood" | "polymarket";

export const STOP_VENUE_LABEL: Record<StopVenue, string> = {
  kraken: "Kraken",
  kalshi: "Kalshi",
  robinhood: "Robinhood",
  polymarket: "Prediction market",
};

/** How an open order at a venue is treated by Stop. */
export type StopClass = "app" | "protective" | "other";

export interface OpenOrderRow {
  readonly id: string;
  readonly cls: StopClass;
  /** Short human label, e.g. "buy ETH/USD limit". */
  readonly label: string;
  /** Kalshi needs the ticker to route a cancel; other venues ignore it. */
  readonly market?: string | null;
  /** Kalshi: "event" or "perps" book. */
  readonly book?: "event" | "perps";
}

export interface CancelOutcome {
  readonly id: string;
  readonly ok: boolean;
  /** The venue's own error text when it refused. */
  readonly error?: string | null;
}

export interface VenueStopReport {
  readonly venue: StopVenue;
  /** null while the key is being read. */
  readonly connected: boolean | null;
  readonly phase: "waiting" | "reading" | "cancelling" | "confirming" | "done";
  /** Open orders this app placed (protective stops not counted). */
  readonly found: number;
  readonly cancelled: number;
  readonly failed: readonly { readonly orderId: string; readonly error: string }[];
  readonly protectiveKept: number;
  /** Open orders this app did not place: left alone. */
  readonly otherLeft: number;
  readonly checkedAtIso: string | null;
  readonly note: string | null;
  /** Ids actually cancelled, so the server can mark its proposal rows. */
  readonly cancelledIds: readonly string[];
}

export function emptyReport(venue: StopVenue): VenueStopReport {
  return { venue, connected: null, phase: "waiting", found: 0, cancelled: 0, failed: [], protectiveKept: 0, otherLeft: 0, checkedAtIso: null, note: null, cancelledIds: [] };
}

export interface VenueStopAdapter {
  readonly venue: StopVenue;
  /** False when no key is stored: the report says "not connected" and nothing is called. */
  connected(): Promise<boolean>;
  listOpen(): Promise<OpenOrderRow[]>;
  cancel(rows: readonly OpenOrderRow[]): Promise<CancelOutcome[]>;
  /** Some venues need no confirm re-read (nothing to cancel there). */
  readonly confirm?: boolean;
}

export interface RunOptions {
  /** Each venue call is abandoned after this long. */
  readonly callTimeoutMs: number;
  /** Extra attempts per call after the first. */
  readonly retries: number;
  readonly backoffMs: number;
  readonly now: () => Date;
  readonly onProgress?: (r: VenueStopReport) => void | Promise<void>;
  readonly sleep?: (ms: number) => Promise<void>;
}

export function errText(e: unknown): string {
  const s = e instanceof Error ? e.message : typeof e === "string" ? e : "the venue did not answer";
  return s.length > 300 ? `${s.slice(0, 297)}...` : s;
}

export async function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<T>((_, rej) => {
        timer = setTimeout(() => rej(new Error(`${what}: no answer within ${Math.round(ms / 1000)}s`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function retrying<T>(fn: () => Promise<T>, what: string, o: RunOptions): Promise<T> {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let last: unknown = null;
  for (let attempt = 0; attempt <= o.retries; attempt++) {
    try {
      return await withTimeout(fn(), o.callTimeoutMs, what);
    } catch (e) {
      last = e;
      if (attempt < o.retries) await sleep(o.backoffMs * (attempt + 1));
    }
  }
  throw last instanceof Error ? last : new Error(errText(last));
}

/**
 * One venue's Stop: read the key, list open orders, cancel this app's
 * non-protective ones (retrying the failures), then re-list to confirm none
 * remain. Protective stop-losses are kept and counted. Orders this app did not
 * place are left alone and counted.
 */
export async function runVenueStop(a: VenueStopAdapter, o: RunOptions): Promise<VenueStopReport> {
  let r: VenueStopReport = { ...emptyReport(a.venue), phase: "reading" };
  const push = async (patch: Partial<VenueStopReport>) => {
    r = { ...r, ...patch };
    try {
      await o.onProgress?.(r);
    } catch {
      // progress is display only; a failed write never stops the cancel run
    }
  };
  await push({});

  let connected = false;
  try {
    connected = await a.connected();
  } catch (e) {
    return finish(r, { connected: false, note: `could not read the stored key: ${errText(e)}` }, o, push);
  }
  if (!connected) return finish(r, { connected: false, note: "not connected" }, o, push);
  await push({ connected: true });

  let open: OpenOrderRow[];
  try {
    open = await retrying(() => a.listOpen(), `${STOP_VENUE_LABEL[a.venue]} order list`, o);
  } catch (e) {
    return finish(r, { failed: [{ orderId: "(order list)", error: errText(e) }], note: "could not list open orders" }, o, push);
  }
  const mine = open.filter((x) => x.cls === "app");
  await push({
    phase: "cancelling",
    found: mine.length,
    protectiveKept: open.filter((x) => x.cls === "protective").length,
    otherLeft: open.filter((x) => x.cls === "other").length,
    checkedAtIso: o.now().toISOString(),
  });

  const cancelled = new Set<string>();
  const lastError = new Map<string, string>();
  let pending = mine;
  for (let attempt = 0; attempt <= o.retries && pending.length > 0; attempt++) {
    let outcomes: CancelOutcome[];
    try {
      outcomes = await withTimeout(a.cancel(pending), o.callTimeoutMs, `${STOP_VENUE_LABEL[a.venue]} cancel`);
    } catch (e) {
      outcomes = pending.map((p) => ({ id: p.id, ok: false, error: errText(e) }));
    }
    for (const out of outcomes) {
      if (out.ok) cancelled.add(out.id);
      else lastError.set(out.id, out.error || "the venue refused the cancel");
    }
    pending = pending.filter((p) => !cancelled.has(p.id));
    // An order the venue never answered for counts as not cancelled yet.
    for (const p of pending) if (!lastError.has(p.id)) lastError.set(p.id, "the venue gave no answer for this order");
    await push({ cancelled: cancelled.size, cancelledIds: [...cancelled] });
    if (pending.length > 0 && attempt < o.retries) await (o.sleep ?? ((ms: number) => new Promise<void>((res) => setTimeout(res, ms))))(o.backoffMs * (attempt + 1));
  }

  let failed = pending.map((p) => ({ orderId: p.id, error: lastError.get(p.id) ?? "not cancelled" }));
  if (a.confirm !== false && mine.length > 0) {
    await push({ phase: "confirming" });
    try {
      const after = await retrying(() => a.listOpen(), `${STOP_VENUE_LABEL[a.venue]} confirm`, o);
      const still = new Set(after.filter((x) => x.cls === "app").map((x) => x.id));
      // The venue's own list is the truth: an "ok" that is still open is a failure,
      // and an order that is gone was cancelled (or filled) either way.
      for (const id of still) {
        if (cancelled.has(id)) {
          cancelled.delete(id);
          failed.push({ orderId: id, error: "still open at the venue after the cancel was accepted" });
        }
      }
      failed = failed.filter((f) => still.has(f.orderId) || f.orderId.startsWith("("));
      await push({ protectiveKept: after.filter((x) => x.cls === "protective").length });
    } catch (e) {
      failed.push({ orderId: "(confirm)", error: `could not re-read open orders to confirm: ${errText(e)}` });
    }
  }
  return finish(r, { cancelled: cancelled.size, cancelledIds: [...cancelled], failed }, o, push);
}

async function finish(
  r: VenueStopReport,
  patch: Partial<VenueStopReport>,
  o: RunOptions,
  push: (p: Partial<VenueStopReport>) => Promise<void>,
): Promise<VenueStopReport> {
  const done: Partial<VenueStopReport> = { ...patch, phase: "done", checkedAtIso: o.now().toISOString() };
  await push(done);
  return { ...r, ...done };
}

/** A venue had an error the holder must see (a not-connected venue is not an error). */
export function reportHasErrors(r: VenueStopReport): boolean {
  return r.failed.length > 0;
}

/** "All trading stopped at HH:MM:SS" or "Stopped with errors, see below". `clock` is the formatted time. */
export function overallStopLine(reports: readonly VenueStopReport[], clock: string): string {
  return reports.some(reportHasErrors) ? "Stopped with errors, see below" : `All trading stopped at ${clock}`;
}

/** The one record line per venue. */
export function venueRecordLine(r: VenueStopReport): string {
  const name = STOP_VENUE_LABEL[r.venue];
  if (r.connected === false && r.failed.length === 0) return `${name}: ${r.note ?? "not connected"}.`;
  const parts = [`${name}: ${r.found} to cancel, ${r.cancelled} cancelled, ${r.failed.length} failed, protective stops kept: ${r.protectiveKept}`];
  if (r.otherLeft > 0) parts.push(`${r.otherLeft} not placed by this app left alone`);
  const line = `${parts.join("; ")}.`;
  return r.failed.length > 0 ? `${line} Errors: ${r.failed.map((f) => `${f.orderId}: ${f.error}`).join("; ")}` : line;
}

// ---------- documented response parsers ----------

const KRAKEN_PROTECTIVE = new Set(["stop-loss", "stop-loss-limit", "trailing-stop", "trailing-stop-limit"]);

export interface KrakenOpenOrder {
  readonly txid: string;
  readonly userref: number | null;
  readonly side: "buy" | "sell";
  readonly ordertype: string;
  readonly pair: string;
  readonly status: string;
}

/** Kraken OpenOrders `result` -> rows. */
export function parseKrakenOpenOrders(result: unknown): KrakenOpenOrder[] {
  const open = (result as { open?: Record<string, unknown> } | null)?.open ?? {};
  const out: KrakenOpenOrder[] = [];
  for (const [txid, raw] of Object.entries(open)) {
    const o = raw as { userref?: unknown; status?: unknown; descr?: { pair?: unknown; type?: unknown; ordertype?: unknown } };
    out.push({
      txid,
      userref: typeof o.userref === "number" && o.userref !== 0 ? o.userref : null,
      side: o.descr?.type === "sell" ? "sell" : "buy",
      ordertype: String(o.descr?.ordertype ?? ""),
      pair: String(o.descr?.pair ?? ""),
      status: String(o.status ?? ""),
    });
  }
  return out;
}

/** A sell-side stop-loss or trailing stop protects a held position: Stop keeps it. */
export function isKrakenProtective(o: Pick<KrakenOpenOrder, "side" | "ordertype">): boolean {
  return o.side === "sell" && KRAKEN_PROTECTIVE.has(o.ordertype);
}

export function classifyKraken(o: KrakenOpenOrder, app: { txids: ReadonlySet<string>; userrefs: ReadonlySet<number>; protectiveTxids: ReadonlySet<string> }): StopClass {
  if (app.protectiveTxids.has(o.txid) || isKrakenProtective(o)) return "protective";
  if (app.txids.has(o.txid) || (o.userref !== null && app.userrefs.has(o.userref))) return "app";
  return "other";
}

/** Kraken CancelOrder `result`: `{ count, pending? }`. count >= 1 or pending means accepted. */
export function krakenCancelAccepted(result: unknown): boolean {
  const r = result as { count?: unknown; pending?: unknown } | null;
  return (typeof r?.count === "number" && r.count >= 1) || r?.pending === true;
}

export interface KalshiOrderRow {
  readonly id: string;
  readonly ticker: string;
  readonly clientOrderId: string | null;
  readonly remaining: number;
}

const fp = (v: unknown): number => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : 0;
};

/** Kalshi GetOrders (event) or GetMarginOrders (perps) body -> resting rows. */
export function parseKalshiOrders(body: unknown): { rows: KalshiOrderRow[]; cursor: string | null } {
  const b = body as { orders?: unknown[]; cursor?: unknown } | null;
  const rows: KalshiOrderRow[] = [];
  for (const raw of b?.orders ?? []) {
    const o = raw as Record<string, unknown>;
    if (typeof o["order_id"] !== "string") continue;
    // Event orders carry status; margin orders do not, so remaining count decides.
    if (typeof o["status"] === "string" && o["status"] !== "resting") continue;
    const remaining = fp(o["remaining_count_fp"] ?? o["remaining_count"]);
    if (!(remaining > 0)) continue;
    rows.push({ id: o["order_id"] as string, ticker: String(o["ticker"] ?? ""), clientOrderId: typeof o["client_order_id"] === "string" ? (o["client_order_id"] as string) : null, remaining });
  }
  const cursor = typeof b?.cursor === "string" && b.cursor ? b.cursor : null;
  return { rows, cursor };
}

/** Kalshi Batch Cancel Orders (V2) body -> per-order outcome. */
export function parseKalshiBatchCancel(body: unknown, asked: readonly string[]): CancelOutcome[] {
  const items = ((body as { orders?: unknown[] } | null)?.orders ?? []) as Record<string, unknown>[];
  const byId = new Map<string, CancelOutcome>();
  for (const it of items) {
    const id = typeof it["order_id"] === "string" ? (it["order_id"] as string) : null;
    if (!id) continue;
    const err = it["error"] as { message?: unknown; code?: unknown } | null | undefined;
    if (err && (err.message || err.code)) byId.set(id, { id, ok: false, error: String(err.message ?? err.code) });
    else byId.set(id, { id, ok: true });
  }
  return asked.map((id) => byId.get(id) ?? { id, ok: false, error: "Kalshi returned no result for this order" });
}

/** Kalshi Cancel Order (V2) and perps Cancel Order body: `{ order_id, reduced_by }`. */
export function kalshiCancelAccepted(body: unknown, id: string): boolean {
  const b = body as { order_id?: unknown; reduced_by?: unknown } | null;
  return b?.order_id === id && b.reduced_by !== undefined;
}

export interface RobinhoodOpenOrder {
  readonly id: string;
  readonly side: "buy" | "sell";
  readonly type: string;
  readonly state: string;
  readonly symbol: string;
  readonly clientOrderId: string | null;
}

/** Robinhood Get Crypto Orders body -> rows; `next` is the next page URL. */
export function parseRobinhoodOrders(body: unknown): { rows: RobinhoodOpenOrder[]; next: string | null } {
  const b = body as { results?: unknown[]; next?: unknown } | null;
  const rows: RobinhoodOpenOrder[] = [];
  for (const raw of b?.results ?? []) {
    const o = raw as Record<string, unknown>;
    if (typeof o["id"] !== "string") continue;
    rows.push({
      id: o["id"] as string,
      side: o["side"] === "sell" ? "sell" : "buy",
      type: String(o["type"] ?? ""),
      state: String(o["state"] ?? ""),
      symbol: String(o["symbol"] ?? ""),
      clientOrderId: typeof o["client_order_id"] === "string" ? (o["client_order_id"] as string) : null,
    });
  }
  return { rows, next: typeof b?.next === "string" && b.next ? b.next : null };
}

/** Robinhood open states: "open", "partially_filled" (v1) and "pending". */
export function robinhoodIsOpen(o: Pick<RobinhoodOpenOrder, "state">): boolean {
  return o.state === "open" || o.state === "partially_filled" || o.state === "pending";
}

export function classifyRobinhood(o: RobinhoodOpenOrder, app: { ids: ReadonlySet<string>; clientIds: ReadonlySet<string> }): StopClass {
  if (o.side === "sell" && (o.type === "stop_loss" || o.type === "stop_limit")) return "protective";
  if (app.ids.has(o.id) || (o.clientOrderId !== null && app.clientIds.has(o.clientOrderId))) return "app";
  return "other";
}
