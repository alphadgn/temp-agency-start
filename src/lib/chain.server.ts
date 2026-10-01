import { createPublicClient, http, type Address } from "viem";
import { robinhood } from "viem/chains";

import { MULTICALL3, TEMP_CONTRACT, TEMP_TOTAL_SUPPLY } from "@/domain/chain";

/**
 * Reading the collection off Robinhood Chain. The contract is ERC-721 but not
 * ERC721Enumerable, so there is no tokenOfOwnerByIndex to call: the owner map
 * is built with ownerOf over every id, batched through Multicall3. A revert
 * means the token is not held by anybody this call can see.
 *
 * The map is cached in memory with the time it was read. It is never presented
 * as live: the read time is returned with it and shown.
 */

export const chainClient = createPublicClient({
  chain: robinhood,
  transport: http(robinhood.rpcUrls.default.http[0], { batch: true, timeout: 20_000 }),
  batch: { multicall: { wait: 16 } },
});

const ERC721_ABI = [
  {
    type: "function",
    name: "ownerOf",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

export interface OwnerMap {
  /** tokenId -> owner address, lowercase. Ids that reverted are absent. */
  readonly owners: ReadonlyMap<number, string>;
  readonly readAtMs: number;
  readonly reverted: number;
}

let cache: OwnerMap | null = null;
let inFlight: Promise<OwnerMap> | null = null;

export const OWNER_MAP_TTL_MS = 10 * 60 * 1000;

export async function balanceOf(address: string): Promise<number | null> {
  try {
    const value = await chainClient.readContract({
      address: TEMP_CONTRACT as Address,
      abi: ERC721_ABI,
      functionName: "balanceOf",
      args: [address as Address],
    });
    return Number(value);
  } catch {
    return null;
  }
}

async function buildOwnerMap(): Promise<OwnerMap> {
  const owners = new Map<number, string>();
  let reverted = 0;
  const CHUNK = 250;

  for (let start = 1; start <= TEMP_TOTAL_SUPPLY; start += CHUNK) {
    const end = Math.min(start + CHUNK - 1, TEMP_TOTAL_SUPPLY);
    const contracts = [];
    for (let id = start; id <= end; id++) {
      contracts.push({
        address: TEMP_CONTRACT as Address,
        abi: ERC721_ABI,
        functionName: "ownerOf" as const,
        args: [BigInt(id)],
      });
    }
    const results = await chainClient.multicall({
      contracts,
      allowFailure: true,
      multicallAddress: MULTICALL3 as Address,
    });
    results.forEach((r, i) => {
      const id = start + i;
      if (r.status === "success" && typeof r.result === "string") {
        owners.set(id, r.result.toLowerCase());
      } else {
        reverted++;
      }
    });
  }

  return { owners, readAtMs: Date.now(), reverted };
}

/** Returns the cached map unless it is older than the TTL or a refresh is asked for. */
export async function ownerMap(refresh: boolean): Promise<OwnerMap> {
  const fresh = cache !== null && Date.now() - cache.readAtMs < OWNER_MAP_TTL_MS;
  if (cache && fresh && !refresh) return cache;
  if (inFlight) return inFlight;
  inFlight = buildOwnerMap()
    .then((map) => {
      cache = map;
      return map;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

export interface HeldTemps {
  readonly tokenIds: readonly number[];
  readonly balance: number | null;
  readonly readAtMs: number;
  /** True when the ids came from a cached read rather than one made just now. */
  readonly cached: boolean;
  readonly note: string | null;
}

/** A cached map younger than this is not re-read on a balance mismatch. */
const LIVE_RECHECK_MS = 30 * 1000;

function idsOwnedBy(map: OwnerMap, owner: string): number[] {
  const ids: number[] = [];
  for (const [id, held] of map.owners) if (held === owner) ids.push(id);
  return ids.sort((a, b) => a - b);
}

export async function tempsHeldBy(address: string, refresh: boolean): Promise<HeldTemps> {
  const wanted = address.toLowerCase();
  const balance = await balanceOf(wanted);
  const before = cache?.readAtMs ?? null;
  let map = await ownerMap(refresh);
  let tokenIds = idsOwnedBy(map, wanted);

  // balanceOf is always live. When it disagrees with a cached map, a TEMP has
  // moved since the map was read: read the chain again rather than show stale ids.
  if (
    balance !== null &&
    balance !== tokenIds.length &&
    Date.now() - map.readAtMs > LIVE_RECHECK_MS
  ) {
    map = await ownerMap(true);
    tokenIds = idsOwnedBy(map, wanted);
  }

  const mismatch = balance !== null && balance !== tokenIds.length;
  return {
    tokenIds,
    balance,
    readAtMs: map.readAtMs,
    cached: before !== null && before === map.readAtMs,
    note: mismatch
      ? `The contract says this address holds ${balance}, and this read found ${tokenIds.length}. The owner map is from ${new Date(map.readAtMs).toISOString()}: refresh it to read the chain again.`
      : null,
  };
}
