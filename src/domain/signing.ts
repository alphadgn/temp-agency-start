/**
 * EIP-712 typed data for one order: one market, one outcome, one price, one
 * size, one expiry, one nonce. Pure construction — no key, no custody, no
 * transfer, no withdrawal. Signing itself is a request to the holder's own
 * wallet (see src/lib/wallet.ts).
 */

export interface OrderMessage {
  readonly market: string;
  readonly questionId: string;
  readonly outcome: "YES" | "NO";
  readonly side: "BUY" | "SELL";
  readonly shares: number;
  /** Limit price in cents. A share pays 100c. */
  readonly priceCents: number;
  /** Seconds since epoch after which this authorisation is void. */
  readonly expiry: number;
  readonly nonce: number;
  readonly tempId: number;
}

export interface TypedData {
  readonly domain: {
    readonly name: string;
    readonly version: string;
    readonly chainId: number;
    readonly verifyingContract: string;
  };
  readonly primaryType: "Order";
  readonly types: Readonly<Record<string, readonly { name: string; type: string }[]>>;
  readonly message: OrderMessage;
}

export const ORDER_TYPES = {
  EIP712Domain: [
    { name: "name", type: "string" },
    { name: "version", type: "string" },
    { name: "chainId", type: "uint256" },
    { name: "verifyingContract", type: "address" },
  ],
  Order: [
    { name: "market", type: "string" },
    { name: "questionId", type: "string" },
    { name: "outcome", type: "string" },
    { name: "side", type: "string" },
    { name: "shares", type: "uint256" },
    { name: "priceCents", type: "uint256" },
    { name: "expiry", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "tempId", type: "uint256" },
  ],
} as const;

/** Placeholder venue exchange address. Nothing in this app can call it. */
export const ORDER_DOMAIN = {
  name: "TEMP Agency Order",
  version: "1",
  chainId: 137,
  verifyingContract: "0x4bfb41d5b3570defd03c39a9a4d8de6bd8b8982e",
} as const;

export function buildOrderTypedData(args: {
  readonly market: string;
  readonly questionId: string;
  readonly outcome: "yes" | "no";
  readonly side: "buy" | "sell";
  readonly shares: number;
  readonly priceCents: number;
  readonly tempId: number;
  /** Caller passes the instant; nothing here reads a clock. */
  readonly nowMs: number;
  readonly ttlMs: number;
  readonly nonce: number;
}): TypedData {
  return {
    domain: ORDER_DOMAIN,
    primaryType: "Order",
    types: ORDER_TYPES,
    message: {
      market: args.market,
      questionId: args.questionId,
      outcome: args.outcome === "yes" ? "YES" : "NO",
      side: args.side === "buy" ? "BUY" : "SELL",
      shares: args.shares,
      priceCents: args.priceCents,
      expiry: Math.floor((args.nowMs + args.ttlMs) / 1000),
      nonce: args.nonce,
      tempId: args.tempId,
    },
  };
}

/** Stable field list for showing the holder the exact struct, not a summary. */
export function typedDataRows(data: TypedData): readonly { key: string; value: string }[] {
  const m = data.message;
  return [
    { key: "domain.name", value: data.domain.name },
    { key: "domain.version", value: data.domain.version },
    { key: "domain.chainId", value: String(data.domain.chainId) },
    { key: "domain.verifyingContract", value: data.domain.verifyingContract },
    { key: "primaryType", value: data.primaryType },
    { key: "Order.market", value: m.market },
    { key: "Order.questionId", value: m.questionId },
    { key: "Order.outcome", value: m.outcome },
    { key: "Order.side", value: m.side },
    { key: "Order.shares", value: String(m.shares) },
    { key: "Order.priceCents", value: String(m.priceCents) },
    { key: "Order.expiry", value: `${m.expiry} (unix seconds)` },
    { key: "Order.nonce", value: String(m.nonce) },
    { key: "Order.tempId", value: String(m.tempId) },
  ];
}

/** FNV-1a over the canonical struct. A digest, not a signature. */
export function orderDigest(data: TypedData): string {
  const canonical = JSON.stringify([data.domain, data.primaryType, data.message]);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < canonical.length; i++) {
    h1 ^= canonical.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = (Math.imul(h2 ^ canonical.charCodeAt(i), 0x85ebca6b) >>> 0) ^ (h1 >>> 7);
    h2 = h2 >>> 0;
  }
  const part = (n: number) => n.toString(16).padStart(8, "0");
  return `0x${part(h1)}${part(h2)}${part((h1 ^ h2) >>> 0)}${part((h1 + h2) >>> 0)}`;
}
