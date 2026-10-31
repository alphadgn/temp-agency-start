import { createHmac } from "node:crypto";
import { privateKeyToAccount } from "viem/accounts";

/**
 * The venue. The only things the stored key ever signs are the CLOB auth
 * message and a Polymarket limit order. There is no transfer, no withdrawal,
 * no sweep and no generic transaction builder in this file or anywhere else
 * in this codebase, and nothing here is ever logged.
 */

const CLOB = "https://clob.polymarket.com";
const CHAIN_ID = 137;

/** The two exchange contracts. Which one is used is read live, never assumed. */
const EXCHANGE = "0x4bFb41d5B3570DeFd03C39a9A4D8dE6Bd8B8982E";
const NEG_RISK_EXCHANGE = "0xC5d563A36AE78145C45a50134d48A1215220f80a";

export interface ApiCreds {
  readonly apiKey: string;
  readonly secret: string;
  readonly passphrase: string;
}

type Hex = `0x${string}`;

function account(privateKey: string) {
  const pk = (privateKey.startsWith("0x") ? privateKey : `0x${privateKey}`) as Hex;
  return privateKeyToAccount(pk);
}

export function addressFor(privateKey: string): string {
  return account(privateKey).address;
}

/* ------------------------------------------------------------------ L1 */

/** Sign the ClobAuth message and derive (or create) the API credentials. */
export async function deriveApiCreds(privateKey: string): Promise<ApiCreds> {
  const acct = account(privateKey);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = 0;
  const signature = await acct.signTypedData({
    domain: { name: "ClobAuthDomain", version: "1", chainId: CHAIN_ID },
    types: {
      ClobAuth: [
        { name: "address", type: "address" },
        { name: "timestamp", type: "string" },
        { name: "nonce", type: "uint256" },
        { name: "message", type: "string" },
      ],
    },
    primaryType: "ClobAuth",
    message: {
      address: acct.address,
      timestamp,
      nonce: BigInt(nonce),
      message: "This message attests that I control the given wallet",
    },
  });

  const headers = {
    POLY_ADDRESS: acct.address,
    POLY_SIGNATURE: signature,
    POLY_TIMESTAMP: timestamp,
    POLY_NONCE: String(nonce),
  };

  const create = await fetch(`${CLOB}/auth/api-key`, { method: "POST", headers });
  if (create.ok) return readCreds(await create.json());

  const derive = await fetch(`${CLOB}/auth/derive-api-key`, { method: "GET", headers });
  if (derive.ok) return readCreds(await derive.json());

  throw new Error(`The venue would not issue API credentials (${derive.status})`);
}

function readCreds(body: unknown): ApiCreds {
  const b = body as { apiKey?: string; secret?: string; passphrase?: string };
  if (!b.apiKey || !b.secret || !b.passphrase) {
    throw new Error("The venue returned incomplete API credentials");
  }
  return { apiKey: b.apiKey, secret: b.secret, passphrase: b.passphrase };
}

/* ------------------------------------------------------------------ L2 */

function l2Headers(
  creds: ApiCreds,
  address: string,
  method: string,
  path: string,
  body?: string,
): Record<string, string> {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const payload = `${timestamp}${method}${path}${body ?? ""}`;
  const key = Buffer.from(creds.secret.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  const digest = createHmac("sha256", key).update(payload).digest("base64");
  const signature = digest.replace(/\+/g, "-").replace(/\//g, "_");
  return {
    POLY_ADDRESS: address,
    POLY_SIGNATURE: signature,
    POLY_TIMESTAMP: timestamp,
    POLY_API_KEY: creds.apiKey,
    POLY_PASSPHRASE: creds.passphrase,
  };
}

/* ------------------------------------------------------- venue constraints */

/** The venue's own minimum tick for this token, read live. */
export async function tickSize(tokenId: string): Promise<number | null> {
  const res = await fetch(`${CLOB}/tick-size?token_id=${encodeURIComponent(tokenId)}`);
  if (!res.ok) return null;
  const body = (await res.json()) as { minimum_tick_size?: unknown };
  const value = Number(body.minimum_tick_size);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Whether this market routes through the neg-risk exchange. */
export async function negRisk(tokenId: string): Promise<boolean | null> {
  const res = await fetch(`${CLOB}/neg-risk?token_id=${encodeURIComponent(tokenId)}`);
  if (!res.ok) return null;
  const body = (await res.json()) as { neg_risk?: unknown };
  return typeof body.neg_risk === "boolean" ? body.neg_risk : null;
}

/** Round a buy limit to the venue's tick, in the holder's favour (down). */
export function roundBuyPrice(priceDecimal: number, tick: number): number {
  const steps = Math.floor(priceDecimal / tick + 1e-9);
  return Math.max(tick, Math.round(steps * tick * 1e6) / 1e6);
}

export interface BalanceState {
  readonly usdc: number | null;
  readonly allowanceOk: boolean | null;
}

/** Collateral balance and exchange allowance, read from the venue itself. */
export async function balanceAllowance(args: {
  creds: ApiCreds;
  address: string;
  signatureType: number;
}): Promise<BalanceState> {
  const path = `/balance-allowance?asset_type=COLLATERAL&signature_type=${args.signatureType}`;
  const res = await fetch(`${CLOB}${path}`, {
    headers: l2Headers(args.creds, args.address, "GET", path),
  });
  if (!res.ok) return { usdc: null, allowanceOk: null };
  const body = (await res.json()) as { balance?: unknown; allowance?: unknown };
  const balance = Number(body.balance);
  const allowance = Number(body.allowance);
  return {
    usdc: Number.isFinite(balance) ? balance / 1e6 : null,
    allowanceOk: Number.isFinite(allowance) ? allowance > 0 : null,
  };
}

/* ----------------------------------------------------------------- order */

export type PlacementResult =
  | { readonly kind: "placed"; readonly orderId: string; readonly priceCents: number; readonly shares: number }
  | { readonly kind: "failed"; readonly error: string }
  | { readonly kind: "unknown"; readonly detail: string };

/**
 * One limit order, GTC, buy only. Never a market order: the whole approval
 * flow is about agreeing to a price, and a market order discards that.
 */
export async function placeLimitBuy(args: {
  privateKey: string;
  creds: ApiCreds;
  tokenId: string;
  /** Limit in cents, as approved. Rounded down to the venue's tick. */
  limitCents: number;
  shares: number;
  signatureType: number;
  funderAddress: string | null;
  /** Kill switch, re-read immediately before POST /order. Throws TradingHaltedError. */
  beforeSend: () => Promise<void>;
}): Promise<PlacementResult> {
  const acct = account(args.privateKey);
  const maker = args.funderAddress ?? acct.address;

  const tick = (await tickSize(args.tokenId)) ?? 0.01;
  const isNegRisk = await negRisk(args.tokenId);
  if (isNegRisk === null) {
    return {
      kind: "failed",
      error: "the venue would not say which exchange this market routes through",
    };
  }

  const price = roundBuyPrice(args.limitCents / 100, tick);
  if (!(price > 0) || price >= 1) return { kind: "failed", error: "the rounded limit price is not tradable" };

  const shares = Math.floor(args.shares);
  const takerAmount = BigInt(Math.round(shares * 1e6)); // shares received
  const makerAmount = BigInt(Math.round(shares * price * 1e6)); // USDC paid
  const salt = BigInt(Math.floor(Math.random() * 1e12) + Date.now());

  const order = {
    salt,
    maker: maker as Hex,
    signer: acct.address,
    taker: "0x0000000000000000000000000000000000000000" as Hex,
    tokenId: BigInt(args.tokenId),
    makerAmount,
    takerAmount,
    expiration: 0n,
    nonce: 0n,
    feeRateBps: 0n,
    side: 0, // BUY
    signatureType: args.signatureType,
  };

  const signature = await acct.signTypedData({
    domain: {
      name: isNegRisk ? "Polymarket Neg Risk CTF Exchange" : "Polymarket CTF Exchange",
      version: "1",
      chainId: CHAIN_ID,
      verifyingContract: (isNegRisk ? NEG_RISK_EXCHANGE : EXCHANGE) as Hex,
    },
    types: {
      Order: [
        { name: "salt", type: "uint256" },
        { name: "maker", type: "address" },
        { name: "signer", type: "address" },
        { name: "taker", type: "address" },
        { name: "tokenId", type: "uint256" },
        { name: "makerAmount", type: "uint256" },
        { name: "takerAmount", type: "uint256" },
        { name: "expiration", type: "uint256" },
        { name: "nonce", type: "uint256" },
        { name: "feeRateBps", type: "uint256" },
        { name: "side", type: "uint8" },
        { name: "signatureType", type: "uint8" },
      ],
    },
    primaryType: "Order",
    message: order,
  });

  const body = JSON.stringify({
    order: {
      salt: Number(order.salt),
      maker,
      signer: acct.address,
      taker: order.taker,
      tokenId: args.tokenId,
      makerAmount: makerAmount.toString(),
      takerAmount: takerAmount.toString(),
      expiration: "0",
      nonce: "0",
      feeRateBps: "0",
      side: "BUY",
      signatureType: args.signatureType,
      signature,
    },
    owner: args.creds.apiKey,
    orderType: "GTC",
  });

  // Kill switch: re-read after signing, immediately before the request leaves.
  await args.beforeSend();
  let res: Response;
  try {
    res = await fetch(`${CLOB}/order`, {
      method: "POST",
      headers: {
        ...l2Headers(args.creds, acct.address, "POST", "/order", body),
        "content-type": "application/json",
      },
      body,
    });
  } catch {
    return {
      kind: "unknown",
      detail: "the request to the venue did not complete and its outcome cannot be read",
    };
  }

  const text = await res.text();
  type OrderReply = {
    success?: boolean;
    orderID?: string;
    orderId?: string;
    errorMsg?: string;
    error?: string;
  };
  let parsed: OrderReply | null = null;
  try {
    parsed = JSON.parse(text) as OrderReply;
  } catch {
    parsed = null;
  }

  if (!parsed) {
    return {
      kind: "unknown",
      detail: `the venue replied ${res.status} with something this app cannot read`,
    };
  }
  const orderId = parsed.orderID ?? parsed.orderId ?? null;
  if (res.ok && parsed.success !== false && orderId) {
    return { kind: "placed", orderId, priceCents: Math.round(price * 1000) / 10, shares };
  }
  const error = parsed.errorMsg ?? parsed.error ?? text.slice(0, 300);
  if (!error) {
    return { kind: "unknown", detail: `the venue replied ${res.status} without saying what happened` };
  }
  return { kind: "failed", error };
}

/* ----------------------------------------------------------- order status */

export type OrderStatus =
  | {
      readonly kind: "known";
      /** What the venue says it has actually matched. */
      readonly filledShares: number;
      readonly originalShares: number;
      /** Limit price in cents, as the venue holds it. */
      readonly priceCents: number;
      /** The venue's own word for the state: LIVE, MATCHED, CANCELED, ... */
      readonly venueStatus: string;
      readonly cancelled: boolean;
    }
  | { readonly kind: "unreadable"; readonly detail: string };

/**
 * What the venue actually says about one order. Silence is never a fill: an
 * unreachable venue or an answer that cannot be read returns "unreadable" and
 * the caller leaves the state alone.
 */
export async function orderStatus(args: {
  creds: ApiCreds;
  address: string;
  orderId: string;
}): Promise<OrderStatus> {
  const path = `/data/order/${args.orderId}`;
  try {
    const res = await fetch(`${CLOB}${path}`, {
      headers: l2Headers(args.creds, args.address, "GET", path),
    });
    if (res.status === 404) {
      return { kind: "unreadable", detail: "the venue does not recognise this order id" };
    }
    if (!res.ok) {
      return { kind: "unreadable", detail: `the venue answered ${res.status}` };
    }
    const body = (await res.json()) as {
      size_matched?: unknown;
      original_size?: unknown;
      price?: unknown;
      status?: unknown;
    };
    const filled = Number(body.size_matched);
    const original = Number(body.original_size);
    const price = Number(body.price);
    const status = typeof body.status === "string" ? body.status : "";
    if (!Number.isFinite(filled) || !Number.isFinite(original) || !status) {
      return { kind: "unreadable", detail: "the venue's answer could not be read" };
    }
    return {
      kind: "known",
      filledShares: filled,
      originalShares: original,
      priceCents: Number.isFinite(price) ? Math.round(price * 1000) / 10 : 0,
      venueStatus: status,
      cancelled: /cancel/i.test(status),
    };
  } catch (e) {
    return {
      kind: "unreadable",
      detail: e instanceof Error ? e.message : "the venue did not answer",
    };
  }
}

/**
 * Cancel one resting order this app placed. Cancel only: it never sells,
 * transfers or withdraws anything.
 */
export async function cancelOrder(args: {
  creds: ApiCreds;
  address: string;
  orderId: string;
}): Promise<{ ok: boolean; detail: string }> {
  const path = "/order";
  const body = JSON.stringify({ orderID: args.orderId });
  try {
    const res = await fetch(`${CLOB}${path}`, {
      method: "DELETE",
      headers: { ...l2Headers(args.creds, args.address, "DELETE", path, body), "Content-Type": "application/json" },
      body,
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, detail: `the venue answered ${res.status}: ${text.slice(0, 200)}` };
    return { ok: true, detail: "cancelled at the venue" };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : "the venue did not answer" };
  }
}
