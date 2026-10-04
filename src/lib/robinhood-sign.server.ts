import { createPrivateKey, sign } from "node:crypto";

import { robinhoodMessage } from "@/domain/robinhood";

/** PKCS#8 DER prefix for a raw 32-byte Ed25519 seed. */
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

/** Base64 Ed25519 signature of `message` with a base64 32-byte seed. */
export function signRobinhood(privateKeyB64: string, message: string): string {
  const seed = Buffer.from(privateKeyB64.trim(), "base64");
  if (seed.length !== 32) throw new Error("The Robinhood private key must be a base64 32-byte Ed25519 key");
  const key = createPrivateKey({ key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]), format: "der", type: "pkcs8" });
  return sign(null, Buffer.from(message, "utf8"), key).toString("base64");
}

export function robinhoodHeaders(args: {
  apiKey: string;
  privateKeyB64: string;
  path: string;
  method: "GET" | "POST";
  body?: string | undefined;
  timestamp?: number;
}): Record<string, string> {
  const timestamp = args.timestamp ?? Math.floor(Date.now() / 1000);
  return {
    "x-api-key": args.apiKey,
    "x-timestamp": String(timestamp),
    "x-signature": signRobinhood(args.privateKeyB64, robinhoodMessage({ ...args, timestamp })),
  };
}
