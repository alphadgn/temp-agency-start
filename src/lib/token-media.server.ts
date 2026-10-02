import { type Address } from "viem";

import { TEMP_CONTRACT } from "@/domain/chain";
import {
  COLLECTION_SIZE,
  metadataUrls,
  parseMetadata,
  type TokenMetadata,
} from "@/domain/collection";
import { ipfsUrls, portraitUrls } from "@/domain/token";

/**
 * Token media, read the way the contract says: tokenURI(id) gives the
 * metadata, and the metadata's `image` gives the portrait. Both are fetched
 * server-side through the gateway list (Filebase first) and cached here, so
 * browsers never queue behind a rate-limited public gateway.
 */

/**
 * Filebase is the gateway that answers; an image nobody asked for before can
 * take it most of a minute to pull from IPFS the first time, and is instant
 * after. The others mostly answer 429 at once, so a short wait is enough.
 */
const FIRST_GATEWAY_TIMEOUT_MS = 60_000;
const OTHER_GATEWAY_TIMEOUT_MS = 10_000;
const TOKEN_URI_ABI = [
  {
    type: "function",
    name: "tokenURI",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ name: "", type: "string" }],
  },
] as const;

const metadataCache = new Map<number, TokenMetadata>();

export function validTokenId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id >= 1 && id <= COLLECTION_SIZE ? id : null;
}

/** tokenURI from the contract; falls back to the known base when the chain read fails. */
async function tokenUri(tokenId: number): Promise<string | null> {
  try {
    const { chainClient } = await import("@/lib/chain.server");
    return await chainClient.readContract({
      address: TEMP_CONTRACT as Address,
      abi: TOKEN_URI_ABI,
      functionName: "tokenURI",
      args: [BigInt(tokenId)],
    });
  } catch {
    return null;
  }
}

/** First gateway that answers with a 2xx wins. */
export async function fetchFirst(
  urls: readonly string[],
  accept: (res: Response) => boolean,
): Promise<{ res: Response | null; tried: string[] }> {
  const tried: string[] = [];
  for (const [i, url] of urls.entries()) {
    try {
      const timeout = i === 0 ? FIRST_GATEWAY_TIMEOUT_MS : OTHER_GATEWAY_TIMEOUT_MS;
      const res = await fetch(url, { signal: AbortSignal.timeout(timeout) });
      if (res.ok && accept(res)) return { res, tried };
      tried.push(`${new URL(url).host} ${res.status}`);
    } catch {
      tried.push(`${new URL(url).host} no answer`);
    }
  }
  return { res: null, tried };
}

export async function tokenMetadata(tokenId: number): Promise<TokenMetadata | null> {
  const cached = metadataCache.get(tokenId);
  if (cached) return cached;
  const uri = await tokenUri(tokenId);
  const urls = uri ? ipfsUrls(uri) : metadataUrls(tokenId);
  const { res } = await fetchFirst(urls, () => true);
  if (!res) return null;
  try {
    const meta = parseMetadata(tokenId, await res.json());
    metadataCache.set(tokenId, meta);
    return meta;
  } catch {
    return null;
  }
}

/** The portrait URLs to try: the metadata's own image first, the known folder after. */
export async function portraitSources(tokenId: number): Promise<readonly string[]> {
  // Alchemy's CDN copy first: fast, and no IPFS gateway in the way.
  const { alchemyConfigured, alchemyImage } = await import("@/lib/alchemy.server");
  if (alchemyConfigured()) {
    const cdn = await alchemyImage(tokenId).catch(() => null);
    if (cdn) return [cdn, ...portraitUrls(tokenId)];
  }
  const meta = await tokenMetadata(tokenId);
  const fromMeta = meta?.image ? ipfsUrls(meta.image) : [];
  return [...new Set([...fromMeta, ...portraitUrls(tokenId)])];
}
