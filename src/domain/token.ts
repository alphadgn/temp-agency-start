/**
 * Token identity: how a TEMP is named and pictured. No fixtures here: the
 * portrait CID is the collection's own, and the id is whatever the holder
 * actually hired.
 */

const PORTRAIT_CID = "QmWBXjZZViatftvLTfn9UpkFzS2Mpvnxmop2vFPpeAByUM";

/**
 * Ordered gateways. Filebase answers first and fast; ipfs.io, dweb.link and
 * nftstorage rate-limit shared traffic (429), and Cloudflare's public gateway
 * is retired, so they are fallbacks only.
 */
export const PORTRAIT_GATEWAYS: readonly string[] = [
  "https://ipfs.filebase.io/ipfs/",
  "https://ipfs.io/ipfs/",
  "https://dweb.link/ipfs/",
  "https://nftstorage.link/ipfs/",
];

/** An ipfs:// URI (as tokenURI and the metadata's image give it) on every gateway. */
export function ipfsUrls(uri: string): readonly string[] {
  if (!uri.startsWith("ipfs://")) return [uri];
  const path = uri.slice("ipfs://".length).replace(/^ipfs\//, "");
  return PORTRAIT_GATEWAYS.map((base) => `${base}${path}`);
}

export function portraitUrls(tokenId: number): readonly string[] {
  return PORTRAIT_GATEWAYS.map((base) => `${base}${PORTRAIT_CID}/${tokenId}`);
}

/**
 * Served by this app, which walks the same gateways server-side with a long
 * timeout and caches the answer. Tried first because the public gateways are
 * often slower than any browser will wait.
 */
export function portraitProxyUrl(tokenId: number): string {
  return `/api/public/temp-image/${tokenId}`;
}

export function padTokenId(tokenId: number): string {
  return `#${tokenId.toString().padStart(4, "0")}`;
}

/** The whole collection. Nothing is minted by this app. */
export const COLLECTION_SIZE = 2222;
