import {
  tidyAsset as tidyAssetCode,
  isFxCash,
  isUsdCash,
  mergeBalances,
  parseBalanceAnswer,
  type MergedBalance,
} from "@/domain/kraken-balance";
import { createHash } from "node:crypto";

import type { PairSpec } from "@/domain/kraken";
import { assetPairs, privatePost, publicGet, type KrakenKey } from "@/lib/kraken.server";

/**
 * The one Kraken balance reader. The Kraken page, the Funds panel, the hire
 * page and the desk funding check all read through here, so they can never
 * disagree about what the holder has.
 *
 * The read is shared across every server instance through the database: one
 * instance holds a short lease and asks Kraken, the others wait for its
 * answer. Parallel private calls from different instances reach Kraken out of
 * nonce order ("Invalid nonce") and get the key paused, which is what left the
 * balances "unknown".
 */

export interface CashLine {
  readonly asset: string;
  readonly balance: number;
  readonly free: number;
  readonly held: number;
  /** Dollars per unit: 1 for USD, USDC, USDT; the Kraken ticker for fiat. Null when unreadable. */
  readonly usdRate: number | null;
  readonly freeUsd: number | null;
}

export interface CoinLine {
  readonly asset: string;
  readonly amount: number;
  /** Amount not held for open orders: what a sell can use. Absent on figures cached before it existed. */
  readonly free?: number;
  readonly bidUsd: number | null;
  readonly valueUsd: number | null;
  readonly reason: string;
}

export interface KrakenBook {
  readonly ok: boolean;
  /** Kraken's own error text when the read failed. Empty when it did not. */
  readonly error: string;
  readonly cash: readonly CashLine[];
  /** Spendable cash in dollars, after Kraken's own order holds. */
  readonly freeCashUsd: number;
  /** Cash Kraken is holding for open orders, in dollars. */
  readonly heldCashUsd: number;
  readonly coins: readonly CoinLine[];
  /** Cash plus every priced coin. */
  readonly totalUsd: number;
  /** False when some cash or coin could not be valued; those are left out. */
  readonly complete: boolean;
  /** The cash currency with the most free money: what the desk buys with. */
  readonly quote: { asset: string; free: number; usdRate: number } | null;
  /** Orders resting at Kraken, read in the same pass. Null when unreadable. */
  readonly openOrders?: number | null;
  /** When Kraken last answered this read. */
  readonly readAtMs?: number;
  /** Set when Kraken refused just now and these are the last figures it gave. */
  readonly staleNote?: string | null;
}

async function readRaw(key: KrakenKey): Promise<Record<string, unknown>> {
  try {
    return await privatePost<Record<string, unknown>>("BalanceEx", {}, key);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    // An invalid key fails both calls the same way: do not ask twice.
    if (/Invalid key|Invalid signature|Invalid nonce/i.test(msg)) throw e;
    return await privatePost<Record<string, unknown>>("Balance", {}, key);
  }
}

/** Every tradeable pair, read at most every ten minutes: it is large and rarely changes. */
const PAIRS_MS = 10 * 60_000;
let pairsCache: { at: number; pairs: Map<string, PairSpec> } | null = null;

async function cachedPairs(): Promise<Map<string, PairSpec> | null> {
  if (pairsCache && Date.now() - pairsCache.at < PAIRS_MS) return pairsCache.pairs;
  try {
    const pairs = await assetPairs();
    pairsCache = { at: Date.now(), pairs };
    return pairs;
  } catch {
    return pairsCache?.pairs ?? null;
  }
}

/**
 * Dollar bids for many assets in one public call, not one call per coin: an
 * account with many small balances otherwise made dozens of requests and ran
 * out of time.
 */
async function usdBids(
  pairs: Map<string, PairSpec> | null,
  assets: readonly string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!pairs || assets.length === 0) return out;
  const wanted: { asset: string; spec: PairSpec }[] = [];
  for (const asset of assets) {
    for (const quote of ["USD", "USDC", "USDT"]) {
      const spec = pairs.get(`${asset}/${quote}`);
      if (spec) wanted.push({ asset, spec });
    }
  }
  if (wanted.length === 0) return out;
  let raw: Record<string, { b?: string[] }> = {};
  try {
    raw = await publicGet<Record<string, { b?: string[] }>>("Ticker", {
      pair: [...new Set(wanted.map((w) => w.spec.krakenName))].join(","),
    });
  } catch {
    return out;
  }
  // First quote that has a bid wins: USD, then USDC, then USDT.
  for (const { asset, spec } of wanted) {
    if (out.has(asset)) continue;
    const bid = Number(raw[spec.krakenName]?.b?.[0]);
    if (Number.isFinite(bid) && bid > 0) out.set(asset, bid);
  }
  return out;
}

/**
 * One read serves every panel for a while: the Funds panel, the Kraken book,
 * the status card and the desk all ask, and Kraken counts every private call
 * against the key. Too many and it locks the key out.
 */
const FRESH_MS = 30_000;
/** How long the last good figures may stand in when Kraken refuses. */
const LAST_GOOD_MS = 60 * 60_000;
const lastGood = new Map<string, KrakenBook>();
const inFlight = new Map<string, Promise<KrakenBook>>();

export async function readKrakenBook(key: KrakenKey): Promise<KrakenBook> {
  const good = lastGood.get(key.apiKey);
  if (good?.readAtMs && Date.now() - good.readAtMs < FRESH_MS) return good;
  const pending = inFlight.get(key.apiKey);
  if (pending) return pending;
  const read = readShared(key).finally(() => inFlight.delete(key.apiKey));
  inFlight.set(key.apiKey, read);
  return read;
}

/** How long one instance may hold the right to ask Kraken. */
const LEASE_S = 25;
/** How long a waiting instance waits for the holder's answer. */
const WAIT_MS = 9_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function scopeOf(apiKey: string): string {
  return createHash("sha256").update(`kraken-book:${apiKey}`).digest("hex");
}

async function sharedRow(scope: string): Promise<KrakenBook | null> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("kraken_book_cache")
      .select("book,read_at")
      .eq("scope", scope)
      .maybeSingle();
    if (!data?.book || !data.read_at) return null;
    return { ...(data.book as unknown as KrakenBook), readAtMs: Date.parse(data.read_at) };
  } catch {
    return null;
  }
}

async function claim(scope: string): Promise<boolean> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.rpc("claim_kraken_read", {
      _scope: scope,
      _lease_seconds: LEASE_S,
    });
    // No table, or the database did not answer: read Kraken directly.
    if (error) return true;
    return data === true;
  } catch {
    return true;
  }
}

async function store(scope: string, book: KrakenBook | null): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (book) {
      await supabaseAdmin.from("kraken_book_cache").upsert(
        {
          scope,
          book: { ...book, staleNote: null } as unknown as never,
          read_at: new Date(book.readAtMs ?? Date.now()).toISOString(),
          lease_until: null,
        },
        { onConflict: "scope" },
      );
    } else {
      // Failed: give up the lease so the next caller may try.
      await supabaseAdmin
        .from("kraken_book_cache")
        .update({ lease_until: null })
        .eq("scope", scope);
    }
  } catch {
    /* the next read tries again */
  }
}

function fresh(book: KrakenBook | null | undefined): book is KrakenBook {
  return !!book?.readAtMs && Date.now() - book.readAtMs < FRESH_MS;
}

function stale(prior: KrakenBook | null | undefined, why: string): KrakenBook | null {
  if (!prior?.readAtMs || Date.now() - prior.readAtMs >= LAST_GOOD_MS) return null;
  const at = new Date(prior.readAtMs).toISOString().slice(11, 16);
  return { ...prior, staleNote: `${why}; figures as of ${at} UTC.` };
}

async function readShared(key: KrakenKey): Promise<KrakenBook> {
  const scope = scopeOf(key.apiKey);
  let shared = await sharedRow(scope);
  if (fresh(shared)) {
    lastGood.set(key.apiKey, shared);
    return shared;
  }

  if (!(await claim(scope))) {
    // Another instance is asking Kraken right now: wait for its answer, or
    // for its lease to end (it failed) and take the read over.
    const until = Date.now() + WAIT_MS;
    let mine = false;
    while (Date.now() < until && !mine) {
      await sleep(700);
      shared = await sharedRow(scope);
      if (fresh(shared)) {
        lastGood.set(key.apiKey, shared);
        return shared;
      }
      mine = await claim(scope);
    }
    if (!mine) {
      const fallback = stale(shared ?? lastGood.get(key.apiKey), "Kraken is slow to answer");
      if (fallback) return fallback;
    }
  }

  const book = await readKrakenBookNow(key);
  if (book.ok) {
    const stamped = { ...book, readAtMs: Date.now(), staleNote: null };
    lastGood.set(key.apiKey, stamped);
    await store(scope, stamped);
    return stamped;
  }
  await store(scope, null);
  const prior = [shared, lastGood.get(key.apiKey)]
    .filter((b): b is KrakenBook => !!b?.readAtMs)
    .sort((a, b) => (b.readAtMs ?? 0) - (a.readAtMs ?? 0))[0];
  return stale(prior, `Kraken refused the latest read (${book.error})`) ?? book;
}

async function readKrakenBookNow(key: KrakenKey): Promise<KrakenBook> {
  let merged: MergedBalance[];
  try {
    merged = mergeBalances(parseBalanceAnswer(await readRaw(key)));
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Kraken did not answer the balance read.",
      cash: [],
      freeCashUsd: 0,
      heldCashUsd: 0,
      coins: [],
      totalUsd: 0,
      complete: false,
      quote: null,
    };
  }

  // Read while this instance holds the lease, so the nonces stay in order.
  let openOrders: number | null = null;
  try {
    const open = await privatePost<{ open?: Record<string, unknown> }>("OpenOrders", {}, key);
    openOrders = Object.keys(open.open ?? {}).length;
  } catch {
    openOrders = null;
  }

  const pairs = await cachedPairs();
  const bids = await usdBids(
    pairs,
    merged.filter((b) => !isUsdCash(b.asset)).map((b) => b.asset),
  );

  const cash: CashLine[] = [];
  const coins: CoinLine[] = [];
  let complete = true;

  for (const b of merged) {
    if (isUsdCash(b.asset) || isFxCash(b.asset)) {
      const rate = isUsdCash(b.asset) ? 1 : (bids.get(b.asset) ?? null);
      if (rate === null) complete = false;
      cash.push({
        asset: b.asset,
        balance: b.balance,
        free: b.free,
        held: b.holdTrade,
        usdRate: rate,
        freeUsd: rate === null ? null : b.free * rate,
      });
      continue;
    }
    const bid = bids.get(b.asset) ?? null;
    if (bid === null) complete = false;
    coins.push({
      asset: b.asset,
      amount: b.balance,
      free: b.free,
      bidUsd: bid,
      valueUsd: bid === null ? null : b.balance * bid,
      reason:
        bid === null
          ? "Kraken shows no dollar bid for this asset, so it is left out of the total."
          : "",
    });
  }

  coins.sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
  const freeCashUsd = cash.reduce((s, c) => s + (c.freeUsd ?? 0), 0);
  const heldCashUsd = cash.reduce((s, c) => s + (c.usdRate === null ? 0 : c.held * c.usdRate), 0);
  const coinsUsd = coins.reduce((s, c) => s + (c.valueUsd ?? 0), 0);

  const best = cash
    .filter((c) => c.usdRate !== null && c.free > 0)
    .sort((a, b) => (b.freeUsd ?? 0) - (a.freeUsd ?? 0))[0];

  return {
    ok: true,
    error: "",
    cash,
    freeCashUsd,
    heldCashUsd,
    coins,
    totalUsd: freeCashUsd + heldCashUsd + coinsUsd,
    complete,
    quote: best ? { asset: best.asset, free: best.free, usdRate: best.usdRate! } : null,
    openOrders,
  };
}

/**
 * Free (sellable) amount of one base asset in a book, merged across Kraken's
 * codes (XETH/ETH, XXBT/XBT, .F and other variants). null = unknown: the
 * read failed or the figures are stale, so no sell is sized from it.
 */
export function freeBaseOf(book: KrakenBook, base: string): number | null {
  if (!book.ok || book.staleNote) return null;
  const { tidyAsset } = require_tidy();
  const want = tidyAsset(base);
  const line = book.coins.find((c) => tidyAsset(c.asset) === want);
  if (!line) return 0;
  return line.free ?? line.amount;
}

function require_tidy() {
  return { tidyAsset: tidyAssetCode };
}
