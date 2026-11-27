import { createHash, createHmac } from "node:crypto";
import { canonicalPair, type PairSpec } from "@/domain/kraken";

/**
 * The Kraken REST client. Server only: this module is never imported by
 * anything the browser can reach, and no function here returns key material.
 *
 * Signing is Kraken's own scheme, unchanged:
 *
 *   API-Sign = base64(HMAC_SHA512(uri_path + SHA256(nonce + post_data)))
 */

const BASE = "https://api.kraken.com";

/* ------------------------------------------------------------------ nonce */

/**
 * Nanosecond-based and strictly monotonic. Millisecond nonces collide the
 * moment two requests leave in the same tick and Kraken answers
 * `EAPI:Invalid nonce`, so the counter never repeats a value even when the
 * clock does.
 */
let lastNonce = 0n;

const WALL_NS_AT_START = BigInt(Date.now()) * 1_000_000n;
const HR_AT_START = process.hrtime.bigint();

/** Epoch nanoseconds, advanced by a monotonic high-resolution clock. */
function epochNanos(): bigint {
  return WALL_NS_AT_START + (process.hrtime.bigint() - HR_AT_START);
}

/**
 * The durable counter. A worker is stateless and short-lived, so an in-process
 * counter resets and Kraken rejects the replay as an invalid nonce. The
 * database holds the last value issued for this key, in microseconds (exact in
 * a float); what goes to Kraken is always nanoseconds, the same scale as the
 * official kraken-cli. Mixing scales was the bug: one nanosecond nonce from the
 * fallback made every later microsecond nonce look stale to Kraken ("Invalid
 * nonce"), and enough of those trip Kraken's "Temporary lockout".
 */
export async function nextPersistedNonce(apiKey: string): Promise<string> {
  const floorMicros = Number(epochNanos() / 1_000n);
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Never wait on the database for long: a slow read falls back to the clock.
    const { data, error } = await Promise.race([
      supabaseAdmin.rpc("next_venue_nonce", { _scope: `kraken:${apiKey}`, _floor: floorMicros }),
      new Promise<{ data: null; error: Error }>((resolve) =>
        setTimeout(() => resolve({ data: null, error: new Error("nonce read timed out") }), 5_000),
      ),
    ]);
    if (error || data === null || data === undefined) return nextNonce();
    return nextNonce(BigInt(Math.round(Number(data))) * 1_000n);
  } catch {
    return nextNonce();
  }
}

/** Nanoseconds, never lower than the last one this process issued. */
export function nextNonce(nowNs?: bigint): string {
  const clock = epochNanos();
  const now = nowNs !== undefined && nowNs > clock ? nowNs : clock;
  const next = now > lastNonce ? now : lastNonce + 1n;
  lastNonce = next;
  return next.toString();
}

/* -------------------------------------------------------------- back-off */

/**
 * After Kraken locks a key out, or rejects its nonce or rate, asking again
 * only extends the lockout. The key is left alone for a while instead.
 */
const BACK_OFF_MS = 3 * 60 * 1000;
const backedOff = new Map<string, number>();

function backOffActive(apiKey: string): number | null {
  const until = backedOff.get(apiKey);
  if (until === undefined) return null;
  if (until <= Date.now()) {
    backedOff.delete(apiKey);
    return null;
  }
  return until;
}

/* ---------------------------------------------------------------- signing */

export function signRequest(args: {
  uriPath: string;
  nonce: string;
  /** The exact body that will be sent: form-encoded, or the JSON string. */
  body: string;
  /** Base64 private key, as Kraken issues it. */
  apiSecret: string;
}): string {
  const sha = createHash("sha256")
    .update(args.nonce + args.body)
    .digest();
  const mac = createHmac("sha512", Buffer.from(args.apiSecret, "base64"));
  mac.update(args.uriPath, "binary" as BufferEncoding);
  mac.update(sha);
  return mac.digest("base64");
}

/* ------------------------------------------------------------------ calls */

/** A call Kraken has not answered by now is abandoned, never left hanging. */
const KRAKEN_TIMEOUT_MS = 20_000;

export interface KrakenResponse<T> {
  readonly error: readonly string[];
  readonly result?: T;
}

async function readKraken<T>(res: Response, what: string): Promise<T> {
  const json = (await res.json()) as KrakenResponse<T>;
  if (json.error && json.error.length > 0) {
    throw new Error(`Kraken refused ${what}: ${json.error.join("; ")}`);
  }
  if (!json.result) throw new Error(`Kraken returned no result for ${what}`);
  return json.result;
}

export async function publicGet<T>(endpoint: string, query: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams(query).toString();
  const url = `${BASE}/0/public/${endpoint}${qs ? `?${qs}` : ""}`;
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(KRAKEN_TIMEOUT_MS),
  });
  return readKraken<T>(res, endpoint);
}

export interface KrakenKey {
  readonly apiKey: string;
  readonly apiSecret: string;
}

export async function privatePost<T>(
  endpoint: string,
  fields: Record<string, string>,
  key: KrakenKey,
): Promise<T> {
  const uriPath = `/0/private/${endpoint}`;
  const until = backOffActive(key.apiKey);
  if (until !== null) {
    throw new Error(
      `Kraken refused ${endpoint}: EGeneral:Temporary lockout (paused here until ${new Date(until).toISOString().slice(11, 16)} UTC so the lockout can clear)`,
    );
  }
  const nonce = await nextPersistedNonce(key.apiKey);
  const body = new URLSearchParams({ nonce, ...fields }).toString();
  const signature = signRequest({ uriPath, nonce, body, apiSecret: key.apiSecret });

  const res = await fetch(`${BASE}${uriPath}`, {
    method: "POST",
    headers: {
      "API-Key": key.apiKey,
      "API-Sign": signature,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body,
    signal: AbortSignal.timeout(KRAKEN_TIMEOUT_MS),
  });
  try {
    return await readKraken<T>(res, endpoint);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (/Temporary lockout|Invalid nonce|Rate limit/i.test(msg)) {
      backedOff.set(key.apiKey, Date.now() + BACK_OFF_MS);
    }
    throw e;
  }
}

/* ------------------------------------------------------------ public reads */

interface RawAssetPair {
  altname?: string;
  wsname?: string;
  base: string;
  quote: string;
  pair_decimals: number;
  lot_decimals: number;
  ordermin?: string;
  costmin?: string;
  tick_size?: string;
  status?: string;
  fees?: [number, number][];
  fees_maker?: [number, number][];
  leverage_buy?: number[];
}

/** Every tradeable spot pair, keyed by the canonical id (`XBT/USD`). */
export async function assetPairs(): Promise<Map<string, PairSpec>> {
  const raw = await publicGet<Record<string, RawAssetPair>>("AssetPairs", {});
  const out = new Map<string, PairSpec>();
  for (const [krakenName, entry] of Object.entries(raw)) {
    if (entry.status && entry.status !== "online") continue;
    // `.d` suffixed names are darkpool duplicates of the same market.
    if (krakenName.endsWith(".d")) continue;
    const canon = canonicalPair(entry.wsname ?? entry.altname ?? krakenName);
    if (canon === null) continue;
    const tick = entry.tick_size ? Number(entry.tick_size) : NaN;
    out.set(canon.id, {
      krakenName,
      canonicalId: canon.id,
      pairDecimals: entry.pair_decimals,
      lotDecimals: entry.lot_decimals,
      orderMin: entry.ordermin ? Number(entry.ordermin) : 0,
      tickSize: Number.isFinite(tick) && tick > 0 ? tick : null,
      costMin: entry.costmin && Number(entry.costmin) > 0 ? Number(entry.costmin) : null,
      takerFeePct: entry.fees?.[0]?.[1] ?? null,
      makerFeePct: entry.fees_maker?.[0]?.[1] ?? null,
      leverageBuyMax: entry.leverage_buy && entry.leverage_buy.length ? Math.max(...entry.leverage_buy) : null,
      base: canon.base,
      quote: canon.quote,
    });
  }
  return out;
}

export interface KrakenTop {
  readonly bid: number | null;
  readonly ask: number | null;
  readonly last: number | null;
  /** Base units traded over the last 24 hours, as Kraken reports it. */
  readonly volume24h: number | null;
  /** 24h volume-weighted average price, quote currency. */
  readonly vwap24h: number | null;
}

export async function ticker(spec: PairSpec): Promise<KrakenTop> {
  const raw = await publicGet<Record<string, { a: string[]; b: string[]; c: string[]; v?: string[]; p?: string[] }>>("Ticker", {
    pair: spec.krakenName,
  });
  const entry = Object.values(raw)[0];
  if (!entry) return { bid: null, ask: null, last: null, volume24h: null, vwap24h: null };
  const num = (v: string | undefined): number | null => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  return {
    bid: num(entry.b?.[0]),
    ask: num(entry.a?.[0]),
    last: num(entry.c?.[0]),
    volume24h: num(entry.v?.[1]),
    vwap24h: num(entry.p?.[1]),
  };
}

/** Displayed depth, both sides of the top `count` levels, in quote currency. */
export async function bookDepthQuote(spec: PairSpec, count = 25): Promise<number | null> {
  const raw = await publicGet<Record<string, { asks: [string, string, number][]; bids: [string, string, number][] }>>("Depth", {
    pair: spec.krakenName,
    count: String(count),
  });
  const entry = Object.values(raw)[0];
  if (!entry) return null;
  let total = 0;
  for (const [p, v] of [...(entry.asks ?? []), ...(entry.bids ?? [])]) {
    const n = Number(p) * Number(v);
    if (Number.isFinite(n)) total += n;
  }
  return total > 0 ? total : null;
}

/** Closes, oldest first, at the given granularity in minutes. Same source as ohlcCandles: the store first, then live. */
export async function ohlcCloses(spec: PairSpec, intervalMinutes: number): Promise<number[]> {
  return (await ohlcCandles(spec, intervalMinutes)).map((c) => c.c);
}

/** Annualised realised volatility from the same candles the mean came from. */
export function realisedSigma(closes: readonly number[], barsPerYear: number): number | null {
  if (closes.length < 3) return null;
  const rets: number[] = [];
  for (let i = 1; i < closes.length; i += 1) {
    const prev = closes[i - 1]!;
    const cur = closes[i]!;
    if (prev > 0 && cur > 0) rets.push(Math.log(cur / prev));
  }
  if (rets.length < 2) return null;
  const mean = rets.reduce((s, r) => s + r, 0) / rets.length;
  const variance = rets.reduce((s, r) => s + (r - mean) ** 2, 0) / (rets.length - 1);
  const sigma = Math.sqrt(variance * barsPerYear);
  return Number.isFinite(sigma) && sigma > 0 ? sigma : null;
}

/* ----------------------------------------------------------- private reads */

export async function balances(key: KrakenKey): Promise<Record<string, string>> {
  return privatePost<Record<string, string>>("Balance", {}, key);
}

/* ---------------------------------------------------------------- ordering */

export interface SpotOrderRequest {
  readonly spec: PairSpec;
  /** Spot, no leverage, no reduce_only. Omitted side stays a buy. Sell is explicit and is not rewritten into a buy. */
  readonly side?: "buy" | "sell";
  readonly volume: number;
  readonly limitPrice: number;
  /** Stamped on the order so reconciliation matches fills without guessing. */
  readonly userref: number;
  /** The account this order is scoped to. Never implicit. */
  readonly accountLabel: string;
  /** Kraken `oflags=post`: post-only, cancelled by Kraken rather than taking liquidity. Absent = off. */
  readonly postOnly?: boolean;
}

export function orderFields(req: SpotOrderRequest, validate: boolean): Record<string, string> {
  // Deliberately absent: `leverage`, `reduce_only`, `oflags=viqc`. Their
  // absence is what keeps "the most this can lose is what it cost" true, and
  // that sentence is in the approval email.
  const fields: Record<string, string> = {
    pair: req.spec.krakenName,
    type: req.side === "sell" ? "sell" : "buy",
    ordertype: "limit",
    volume: req.volume.toFixed(req.spec.lotDecimals),
    price: req.limitPrice.toFixed(req.spec.pairDecimals),
    timeinforce: "GTC",
    userref: String(req.userref),
  };
  if (req.postOnly === true) fields["oflags"] = "post";
  if (validate) fields["validate"] = "true";
  return fields;
}

export interface OrderPreflight {
  readonly ok: boolean;
  readonly detail: string;
}

/**
 * `validate=true`. Kraken checks the order and places nothing, so a rejection
 * surfaces before the holder's approval is consumed rather than after it.
 */
export async function preflightOrder(
  req: SpotOrderRequest,
  key: KrakenKey,
): Promise<OrderPreflight> {
  try {
    const result = await privatePost<{ descr?: { order?: string } }>(
      "AddOrder",
      orderFields(req, true),
      key,
    );
    return { ok: true, detail: result.descr?.order ?? "accepted by the venue's own check" };
  } catch (err) {
    return {
      ok: false,
      detail: err instanceof Error ? err.message : "the venue rejected the order",
    };
  }
}

/**
 * Whether this key may actually create orders. Reading a balance proves the
 * funds permission and nothing else, so this asks the venue the question that
 * matters, with validate=true: it places nothing.
 */
export async function probeTrading(key: KrakenKey): Promise<{ canTrade: boolean; detail: string }> {
  try {
    await privatePost(
      "AddOrder",
      {
        pair: "XXBTZUSD",
        type: "buy",
        ordertype: "limit",
        // Far below any market, and validated only: nothing can rest or fill.
        price: "1.0",
        volume: "0.0001",
        validate: "true",
      },
      key,
    );
    return { canTrade: true, detail: "the key may create orders" };
  } catch (err) {
    const message = err instanceof Error ? err.message : "the venue refused the check";
    if (/permission/i.test(message)) {
      return { canTrade: false, detail: "the key has no permission to create orders" };
    }
    // A rejection about the order itself still proves the permission exists.
    return { canTrade: true, detail: message };
  }
}

/**
 * Whether this key may cancel orders: needed by any strategy with a stop,
 * because moving the stop is cancel-and-replace. Asks Kraken to cancel an
 * order id that cannot exist; "unknown order" proves the permission and
 * nothing is cancelled.
 */
export async function probeCancel(key: KrakenKey): Promise<{ canCancel: boolean; detail: string }> {
  try {
    await privatePost("CancelOrder", { txid: "OAAAAA-AAAAA-AAAAAA" }, key);
    return { canCancel: true, detail: "the key may cancel orders" };
  } catch (err) {
    const message = err instanceof Error ? err.message : "the venue refused the check";
    if (/permission/i.test(message)) return { canCancel: false, detail: "the key has no permission to cancel orders" };
    if (/unknown order|invalid order|EOrder/i.test(message)) return { canCancel: true, detail: "the key may cancel orders" };
    return { canCancel: false, detail: `Kraken did not confirm the cancel permission: ${message.slice(0, 160)}` };
  }
}

export interface PlacedOrder {
  readonly txid: string;
  readonly description: string;
}

/**
 * `beforeSend` is the kill switch's last-moment gate: it runs after every
 * other check and immediately before AddOrder leaves. It is required so no
 * caller can send a buy without it.
 */
export async function placeSpotOrder(req: SpotOrderRequest, key: KrakenKey, beforeSend: () => Promise<void>): Promise<PlacedOrder> {
  await beforeSend();
  const result = await privatePost<{ txid?: string[]; descr?: { order?: string } }>(
    "AddOrder",
    orderFields(req, false),
    key,
  );
  const txid = result.txid?.[0];
  if (!txid) throw new Error("Kraken accepted the order but returned no transaction id");
  return { txid, description: result.descr?.order ?? "" };
}

export interface OrderState {
  readonly status: string;
  readonly volumeExecuted: number;
  readonly volume: number;
  readonly averagePrice: number | null;
  readonly userref: number | null;
  /** Quote-currency fee Kraken actually charged. Never assumed to be zero. */
  readonly feeQuote: number;
}

export async function queryOrder(txid: string, key: KrakenKey): Promise<OrderState | null> {
  const result = await privatePost<
    Record<
      string,
      {
        status: string;
        vol: string;
        vol_exec: string;
        price: string;
        fee?: string;
        userref?: number;
      }
    >
  >("QueryOrders", { txid }, key);
  const entry = result[txid];
  if (!entry) return null;
  const avg = Number(entry.price);
  return {
    feeQuote: Number(entry.fee ?? 0) || 0,
    status: entry.status,
    volume: Number(entry.vol),
    volumeExecuted: Number(entry.vol_exec),
    averagePrice: Number.isFinite(avg) && avg > 0 ? avg : null,
    userref: entry.userref ?? null,
  };
}

export async function openOrderIds(key: KrakenKey): Promise<Set<string>> {
  const result = await privatePost<{ open?: Record<string, unknown> }>("OpenOrders", {}, key);
  return new Set(Object.keys(result.open ?? {}));
}

/** OpenOrders with the fields the kill switch needs (docs: get-open-orders). Read only. */
export async function openOrdersDetailed(key: KrakenKey): Promise<import("@/domain/venue-stop").KrakenOpenOrder[]> {
  const { parseKrakenOpenOrders } = await import("@/domain/venue-stop");
  return parseKrakenOpenOrders(await privatePost<unknown>("OpenOrders", {}, key));
}

/** CancelOrder by txid; true when Kraken reports count >= 1 or pending (docs: cancel-order). */
export async function cancelOrderAccepted(txid: string, key: KrakenKey): Promise<boolean> {
  const { krakenCancelAccepted } = await import("@/domain/venue-stop");
  return krakenCancelAccepted(await privatePost<unknown>("CancelOrder", { txid }, key));
}

/** Kraken's 30-day volume fee tier per pair, percent (docs: get-trade-volume). Read only. */
export async function tradeVolumeFees(key: KrakenKey, pairs: readonly string[]): Promise<unknown> {
  return privatePost<unknown>("TradeVolume", { pair: pairs.join(",") }, key);
}

/**
 * Cancel one open order by txid, and only when it carries this app's userref.
 * Cancel only: there is no sell, transfer or withdrawal path.
 */
export async function cancelOwnOrder(
  txid: string,
  userref: number | null,
  key: KrakenKey,
): Promise<{ ok: boolean; detail: string }> {
  try {
    const state = await queryOrder(txid, key);
    if (!state) return { ok: false, detail: "Kraken does not recognise this order" };
    if (userref !== null && state.userref !== null && state.userref !== userref) {
      return {
        ok: false,
        detail: "this order does not carry this app's reference, so it was left alone",
      };
    }
    if (state.status !== "open" && state.status !== "pending") {
      return { ok: false, detail: `the order is already ${state.status}` };
    }
    await privatePost("CancelOrder", { txid }, key);
    return { ok: true, detail: "cancelled at Kraken" };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : "Kraken did not answer" };
  }
}

export interface KrakenTrade {
  readonly tradeId: string;
  readonly orderId: string;
  readonly pair: string;
  readonly side: "buy" | "sell";
  /** Fill price in quote units, as Kraken reported it. */
  readonly price: number;
  readonly volume: number;
  /** price x volume in quote units, as Kraken reported it. */
  readonly cost: number;
  /** Fee Kraken charged, quote units. */
  readonly fee: number;
  readonly timeMs: number;
}

/** Every trade (full or partial fill) Kraken reports for one order. */
export async function orderTrades(txid: string, key: KrakenKey): Promise<KrakenTrade[]> {
  const orders = await privatePost<Record<string, { trades?: string[] }>>(
    "QueryOrders",
    { txid, trades: "true" },
    key,
  );
  const ids = orders[txid]?.trades ?? [];
  if (ids.length === 0) return [];
  const out: KrakenTrade[] = [];
  for (let i = 0; i < ids.length; i += 20) {
    const batch = ids.slice(i, i + 20);
    const res = await privatePost<
      Record<string, { ordertxid: string; pair: string; time: number; type: string; price: string; cost: string; fee: string; vol: string }>
    >("QueryTrades", { txid: batch.join(",") }, key);
    for (const [tradeId, t] of Object.entries(res)) {
      out.push({
        tradeId,
        orderId: t.ordertxid,
        pair: t.pair,
        side: t.type === "sell" ? "sell" : "buy",
        price: Number(t.price),
        volume: Number(t.vol),
        cost: Number(t.cost),
        fee: Number(t.fee) || 0,
        timeMs: Math.round(Number(t.time) * 1000),
      });
    }
  }
  return out;
}

/* ------------------------------------------------------- candles and exits */

/**
 * Full OHLC candles, oldest first. Public data only. Read from the price
 * store (`candles`) when it is current, otherwise fetched live from Kraken
 * and written back to the store, so indicators are warm from the first run.
 */
export async function ohlcCandles(spec: PairSpec, intervalMinutes: number): Promise<import("@/domain/indicators").Candle[]> {
  const { readStoredCandles, upsertCandles } = await import("@/lib/candles.server");
  const stored = await readStoredCandles(spec.canonicalId, intervalMinutes);
  if (stored && stored.length > 0) return stored;
  const live = await ohlcLive(spec, intervalMinutes);
  try {
    await upsertCandles(spec.canonicalId, intervalMinutes, live, "ohlc");
  } catch {
    // The store is a cache of public data: a failed write never blocks a read.
  }
  return live.map(({ t, o, h, l, c, v }) => ({ t, o, h, l, c, v }));
}

/** Kraken's public OHLC, live, oldest first (about 720 candles, or those after `sinceSec`). */
export async function ohlcLive(spec: PairSpec, intervalMinutes: number, sinceSec?: number): Promise<import("@/domain/candles").StoredCandle[]> {
  const { parseKrakenOhlc } = await import("@/domain/candles");
  const query: Record<string, string> = { pair: spec.krakenName, interval: String(intervalMinutes) };
  if (sinceSec !== undefined) query["since"] = String(sinceSec);
  const raw = await publicGet<Record<string, unknown>>("OHLC", query);
  return parseKrakenOhlc(Object.entries(raw).find(([k]) => k !== "last")?.[1]);
}

/** One page (up to 1,000) of Kraken's public trades after `since` (seconds, or the previous page's `last`). */
export async function publicTrades(spec: PairSpec, since: string): Promise<{ trades: unknown; last: string }> {
  const raw = await publicGet<Record<string, unknown>>("Trades", { pair: spec.krakenName, since, count: "1000" });
  const trades = Object.entries(raw).find(([k]) => k !== "last")?.[1];
  return { trades, last: String(raw["last"] ?? since) };
}

export interface ExitOrderRequest {
  readonly spec: PairSpec;
  /** Already capped by the caller at the position's remaining app-opened quantity. */
  readonly volume: number;
  readonly ordertype: "limit" | "market" | "stop-loss" | "trailing-stop";
  /** Limit price for "limit", trigger price for "stop-loss"; ignored for "market" and "trailing-stop". */
  readonly price: number | null;
  /** "trailing-stop" only: the trailing offset in percent (Kraken: price "+<pct>%", direction set by the sell). */
  readonly trailingPct?: number;
  /** "limit" only: post-only (`oflags=post`), for a maker take-profit. */
  readonly postOnly?: boolean;
  readonly userref: number;
}

/**
 * A SELL that closes or trims a position this app opened. Called only from
 * `src/lib/positions.server.ts`, which passes a position id and caps the
 * volume at the remaining quantity. Spot only: no leverage, no reduce_only
 * margin flags, never a short.
 */
export async function placeExitOrder(req: ExitOrderRequest, key: KrakenKey): Promise<PlacedOrder> {
  if (!(req.volume > 0)) throw new Error("exit volume must be positive");
  const fields: Record<string, string> = {
    pair: req.spec.krakenName,
    type: "sell",
    ordertype: req.ordertype,
    volume: req.volume.toFixed(req.spec.lotDecimals),
    userref: String(req.userref),
  };
  if (req.ordertype === "trailing-stop") {
    // Kraken AddOrder: a trailing stop's price is the relative offset, "+" prefix, "%" suffix for percent.
    if (!(req.trailingPct && req.trailingPct > 0)) throw new Error("trailing offset missing");
    fields["price"] = `+${Number(req.trailingPct.toFixed(2))}%`;
  } else if (req.ordertype !== "market") {
    if (req.price === null || !(req.price > 0)) throw new Error("exit price missing");
    fields["price"] = req.price.toFixed(req.spec.pairDecimals);
  }
  if (req.ordertype === "limit") fields["timeinforce"] = "GTC";
  if (req.ordertype === "limit" && req.postOnly === true) fields["oflags"] = "post";
  const result = await privatePost<{ txid?: string[]; descr?: { order?: string } }>("AddOrder", fields, key);
  const txid = result.txid?.[0];
  if (!txid) throw new Error("Kraken accepted the sell but returned no transaction id");
  return { txid, description: result.descr?.order ?? "" };
}

/** Cancel an order by txid regardless of side (used for protective stops this app placed). */
export async function cancelOrderById(txid: string, key: KrakenKey): Promise<void> {
  await privatePost("CancelOrder", { txid }, key);
}

export interface ClosedOrderSummary {
  readonly txid: string;
  readonly userref: number | null;
  /** Kraken's altname-style pair from the order description, e.g. "ETHUSDC". */
  readonly pair: string;
  readonly type: "buy" | "sell";
  readonly ordertype: string;
  readonly status: string;
  readonly volumeExecuted: number;
  readonly closedAtMs: number | null;
}

/** Closed orders since `startSec` (up to `maxPages` pages of 50). Read only. */
export async function closedOrdersSince(key: KrakenKey, startSec: number, maxPages = 4): Promise<ClosedOrderSummary[]> {
  const out: ClosedOrderSummary[] = [];
  for (let page = 0; page < maxPages; page++) {
    const res = await privatePost<{ closed?: Record<string, { userref?: number | null; status: string; vol_exec: string; closetm?: number; descr?: { pair?: string; type?: string; ordertype?: string } }>; count?: number }>(
      "ClosedOrders",
      { start: String(Math.floor(startSec)), ofs: String(page * 50) },
      key,
    );
    const entries = Object.entries(res.closed ?? {});
    for (const [txid, o] of entries) {
      out.push({
        txid,
        userref: typeof o.userref === "number" ? o.userref : null,
        pair: o.descr?.pair ?? "",
        type: o.descr?.type === "sell" ? "sell" : "buy",
        ordertype: o.descr?.ordertype ?? "",
        status: o.status,
        volumeExecuted: Number(o.vol_exec) || 0,
        closedAtMs: typeof o.closetm === "number" ? Math.round(o.closetm * 1000) : null,
      });
    }
    if (entries.length < 50 || out.length >= (res.count ?? 0)) break;
  }
  return out;
}

/** The account's own trade history since `startSec` (Kraken TradesHistory, up to `maxPages` pages of 50). Read only. */
export async function tradesHistorySince(key: KrakenKey, startSec: number, maxPages = 4): Promise<KrakenTrade[]> {
  const out: KrakenTrade[] = [];
  for (let page = 0; page < maxPages; page++) {
    const res = await privatePost<{
      trades?: Record<string, { ordertxid: string; pair: string; time: number; type: string; price: string; cost: string; fee: string; vol: string }>;
      count?: number;
    }>("TradesHistory", { start: String(Math.floor(startSec)), ofs: String(page * 50) }, key);
    const entries = Object.entries(res.trades ?? {});
    for (const [tradeId, t] of entries) {
      out.push({
        tradeId,
        orderId: t.ordertxid,
        pair: t.pair,
        side: t.type === "sell" ? "sell" : "buy",
        price: Number(t.price),
        volume: Number(t.vol),
        cost: Number(t.cost),
        fee: Number(t.fee) || 0,
        timeMs: Math.round(Number(t.time) * 1000),
      });
    }
    if (entries.length < 50 || out.length >= (res.count ?? 0)) break;
  }
  return out;
}
