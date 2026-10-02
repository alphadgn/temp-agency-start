import { TEMP_CONTRACT } from "@/domain/chain";

/**
 * Alchemy's NFT API on Robinhood Chain: which TEMPs a wallet holds, with a
 * cached image for each, in one or two calls. The public RPC rate-limits the
 * 2,222 ownerOf reads a holdings list would otherwise need. The key is a
 * server secret (ALCHEMY_API_KEY) and never reaches a browser.
 */

const NETWORK = "robinhood-mainnet";
const TIMEOUT_MS = 20_000;

export function alchemyConfigured(): boolean {
  return Boolean(process.env["ALCHEMY_API_KEY"]);
}

function base(): string {
  const key = process.env["ALCHEMY_API_KEY"];
  if (!key) throw new Error("ALCHEMY_API_KEY is not set");
  return `https://${NETWORK}.g.alchemy.com/nft/v3/${key}`;
}

interface AlchemyNft {
  readonly tokenId: string;
  readonly raw?: {
    readonly metadata?: { readonly rarity?: { readonly rank?: number | null } | null } | null;
  } | null;
  readonly image?: {
    readonly cachedUrl?: string | null;
    readonly thumbnailUrl?: string | null;
  } | null;
}

export interface AlchemyHolding {
  readonly tokenId: number;
  /** Alchemy's CDN copy of the portrait; null when it has none yet. */
  readonly imageUrl: string | null;
  /** OpenSea's rarity rank (OpenRarity) out of 2,222, 1 the rarest; null when unranked. */
  readonly rarityRank: number | null;
}

function rarityOf(nft: AlchemyNft): number | null {
  const rank = Number(nft.raw?.metadata?.rarity?.rank);
  return Number.isInteger(rank) && rank > 0 ? rank : null;
}

function imageOf(nft: AlchemyNft): string | null {
  return nft.image?.cachedUrl ?? nft.image?.thumbnailUrl ?? null;
}

/** Every TEMP the owner holds, following Alchemy's pages. */
export async function alchemyHoldings(owner: string): Promise<AlchemyHolding[]> {
  const out: AlchemyHolding[] = [];
  let pageKey: string | undefined;
  for (let page = 0; page < 30; page++) {
    const qs = new URLSearchParams({
      owner,
      withMetadata: "true",
      pageSize: "100",
    });
    qs.append("contractAddresses[]", TEMP_CONTRACT);
    if (pageKey) qs.set("pageKey", pageKey);
    const res = await fetch(`${base()}/getNFTsForOwner?${qs}`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Alchemy answered ${res.status}`);
    const body = (await res.json()) as { ownedNfts?: AlchemyNft[]; pageKey?: string | null };
    for (const nft of body.ownedNfts ?? []) {
      const id = Number(nft.tokenId);
      if (Number.isInteger(id)) {
        out.push({ tokenId: id, imageUrl: imageOf(nft), rarityRank: rarityOf(nft) });
      }
    }
    if (!body.pageKey) break;
    pageKey = body.pageKey;
  }
  return out.sort((a, b) => a.tokenId - b.tokenId);
}

const imageCache = new Map<number, string | null>();

/** Alchemy's CDN image for one token, cached for the life of the worker. */
export async function alchemyImage(tokenId: number): Promise<string | null> {
  if (imageCache.has(tokenId)) return imageCache.get(tokenId) ?? null;
  const qs = new URLSearchParams({ contractAddress: TEMP_CONTRACT, tokenId: String(tokenId) });
  const res = await fetch(`${base()}/getNFTMetadata?${qs}`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const url = imageOf((await res.json()) as AlchemyNft);
  imageCache.set(tokenId, url);
  return url;
}
