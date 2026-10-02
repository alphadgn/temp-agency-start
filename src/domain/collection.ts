import { PORTRAIT_GATEWAYS } from "./token";

/** The issued collection. Ids run 1..2222. */
export const COLLECTION_SIZE = 2222;

const METADATA_CID = "QmXz8LVxkEcGKAA2ZW8NoULKL1P4HMsJa31jdKws1cu17g";

/** Extensionless metadata path, same gateway order as the portraits. */
export function metadataUrls(tokenId: number): readonly string[] {
  return PORTRAIT_GATEWAYS.map((base) => `${base}${METADATA_CID}/${tokenId}`);
}

export interface Trait {
  readonly trait_type: string;
  readonly value: string;
}

export interface TokenMetadata {
  readonly tokenId: number;
  readonly name: string | null;
  readonly description: string | null;
  readonly traits: readonly Trait[];
  /** The image URI the metadata names, usually ipfs://. */
  readonly image: string | null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : null;
}

/** Parse defensively: gateways serve whatever the CID holds. */
export function parseMetadata(tokenId: number, raw: unknown): TokenMetadata {
  const obj = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const rawTraits = Array.isArray(obj["attributes"])
    ? (obj["attributes"] as unknown[])
    : Array.isArray(obj["traits"])
      ? (obj["traits"] as unknown[])
      : [];

  const traits: Trait[] = [];
  for (const entry of rawTraits) {
    if (typeof entry !== "object" || entry === null) continue;
    const row = entry as Record<string, unknown>;
    const type = asString(row["trait_type"]) ?? asString(row["type"]);
    const value = asString(row["value"]);
    if (type === null || value === null) continue;
    traits.push({ trait_type: type, value });
  }

  return {
    tokenId,
    name: asString(obj["name"]),
    description: asString(obj["description"]),
    traits,
    image: asString(obj["image"]),
  };
}

/** Served by this app: tokenURI read from the contract, fetched server-side and cached. */
export function metadataProxyUrl(tokenId: number): string {
  return `/api/public/temp-meta/${tokenId}`;
}

/** The app's own copy first, then the gateways in order. First one that answers wins. */
export async function fetchMetadata(tokenId: number, signal?: AbortSignal): Promise<TokenMetadata> {
  let lastError: unknown = null;
  for (const url of [metadataProxyUrl(tokenId), ...metadataUrls(tokenId)]) {
    try {
      const response = await fetch(url, { signal: signal ?? null });
      if (!response.ok) {
        lastError = new Error(`${response.status} from ${url}`);
        continue;
      }
      return parseMetadata(tokenId, await response.json());
    } catch (error) {
      if (signal?.aborted) throw error;
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("No gateway answered for this token.");
}

export const DATASET_NOTICE =
  "Rarity ranking and trait search are not available until the collection dataset is loaded. This build has no baked trait data, and building one by fetching 2,222 metadata files from a gateway is not acceptable, so no rarity number is shown or inferred.";
