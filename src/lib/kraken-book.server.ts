import {
  isFxCash,
  isUsdCash,
  mergeBalances,
  parseBalanceAnswer,
  type MergedBalance,
} from "@/domain/kraken-balance";
import type { PairSpec } from "@/domain/kraken";
import { assetPairs, privatePost, ticker, type KrakenKey } from "@/lib/kraken.server";

/**
 * The one Kraken balance reader. The Kraken page, the Funds panel, the hire
 * page and the desk funding check all read through here, so they can never
 * disagree about what the holder has.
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

async function usdBid(pairs: Map<string, PairSpec> | null, asset: string): Promise<number | null> {
  if (!pairs) return null;
  for (const quote of ["USD", "USDC", "USDT"]) {
    const spec = pairs.get(`${asset}/${quote}`);
    if (!spec) continue;
    try {
      const top = await ticker(spec);
      if (top.bid !== null) return top.bid;
    } catch {
      /* try the next quote */
    }
  }
  return null;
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
  const read = readKrakenBookNow(key)
    .then((book) => {
      if (book.ok) {
        const stamped = { ...book, readAtMs: Date.now(), staleNote: null };
        lastGood.set(key.apiKey, stamped);
        return stamped;
      }
      const prior = lastGood.get(key.apiKey);
      if (prior?.readAtMs && Date.now() - prior.readAtMs < LAST_GOOD_MS) {
        const at = new Date(prior.readAtMs).toISOString().slice(11, 16);
        return {
          ...prior,
          staleNote: `Kraken refused the latest read (${book.error}); figures as of ${at} UTC.`,
        };
      }
      return book;
    })
    .finally(() => inFlight.delete(key.apiKey));
  inFlight.set(key.apiKey, read);
  return read;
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

  let pairs: Map<string, PairSpec> | null = null;
  try {
    pairs = await assetPairs();
  } catch {
    pairs = null;
  }

  const cash: CashLine[] = [];
  const coins: CoinLine[] = [];
  let complete = true;

  for (const b of merged) {
    if (isUsdCash(b.asset) || isFxCash(b.asset)) {
      const rate = isUsdCash(b.asset) ? 1 : await usdBid(pairs, b.asset);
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
    const bid = await usdBid(pairs, b.asset);
    if (bid === null) complete = false;
    coins.push({
      asset: b.asset,
      amount: b.balance,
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
  };
}
