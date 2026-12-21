import { createPublicClient, http, type Address, type TransactionReceipt } from "viem";
import { robinhood } from "viem/chains";

import { firstReadable } from "@/domain/agent-registry";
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

/** Last completed owner read only; never starts a costly collection-wide scan. */
export function cachedOwnerMap(): OwnerMap | null {
  return cache;
}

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

/**
 * ownerOf for a set of ids, in multicall chunks. One eth_call per chunk (the
 * default calldata limit would split each chunk into dozens of calls, and the
 * public RPC rate-limits them). Returns the ids it could not read.
 */
async function readOwners(
  ids: readonly number[],
  chunk: number,
  owners: Map<number, string>,
): Promise<number[]> {
  const failed: number[] = [];
  for (let i = 0; i < ids.length; i += chunk) {
    const slice = ids.slice(i, i + chunk);
    try {
      const results = await chainClient.multicall({
        contracts: slice.map((id) => ({
          address: TEMP_CONTRACT as Address,
          abi: ERC721_ABI,
          functionName: "ownerOf" as const,
          args: [BigInt(id)],
        })),
        allowFailure: true,
        batchSize: 65_536,
        multicallAddress: MULTICALL3 as Address,
      });
      results.forEach((r, j) => {
        const id = slice[j]!;
        if (r.status === "success" && typeof r.result === "string") {
          owners.set(id, r.result.toLowerCase());
        } else {
          failed.push(id);
        }
      });
    } catch {
      failed.push(...slice);
    }
  }
  return failed;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function buildOwnerMap(): Promise<OwnerMap> {
  const owners = new Map<number, string>();
  const all = Array.from({ length: TEMP_TOTAL_SUPPLY }, (_, i) => i + 1);

  // A failure is usually the RPC refusing under load, not a burned token, so
  // it is asked again, in smaller chunks and after a pause, before it counts.
  let pending = await readOwners(all, 250, owners);
  for (let round = 1; round <= 3 && pending.length > 0; round++) {
    await sleep(400 * round);
    pending = await readOwners(pending, 50, owners);
  }

  return { owners, readAtMs: Date.now(), reverted: pending.length };
}

/** A map that could not read every token is rebuilt soon, not kept for the full TTL. */
const PARTIAL_MAP_TTL_MS = 30 * 1000;

/** Returns the cached map unless it is older than the TTL or a refresh is asked for. */
export async function ownerMap(refresh: boolean): Promise<OwnerMap> {
  const ttl = cache !== null && cache.reverted > 0 ? PARTIAL_MAP_TTL_MS : OWNER_MAP_TTL_MS;
  const fresh = cache !== null && Date.now() - cache.readAtMs < ttl;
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

/** ownerOf for just these ids, read now: the hire-time ownership check. */
export async function ownersOf(ids: readonly number[]): Promise<Map<number, string>> {
  const owners = new Map<number, string>();
  let pending = await readOwners(ids, 100, owners);
  for (let round = 1; round <= 3 && pending.length > 0; round++) {
    await sleep(400 * round);
    pending = await readOwners(pending, 25, owners);
  }
  return owners;
}

/**
 * Single reads that a holder is waiting on (who holds one TEMP, one receipt)
 * go to the keyed Alchemy RPC first and the public RPC second, each asked
 * directly without Multicall3 and retried: the public RPC alone drops reads
 * under load, and one dropped read must not look like an unreadable chain.
 * Clients are built per call because the key is only readable inside a request.
 */
function resilientClients() {
  const key = process.env["ALCHEMY_API_KEY"];
  const urls = [
    ...(key ? [`https://robinhood-mainnet.g.alchemy.com/v2/${key}`] : []),
    robinhood.rpcUrls.default.http[0],
  ];
  return urls.map((url) => createPublicClient({ chain: robinhood, transport: http(url, { timeout: 10_000, retryCount: 1 }) }));
}

type ResilientClient = ReturnType<typeof resilientClients>[number];

export async function resilientRead<T>(read: (client: ResilientClient) => Promise<T>): Promise<T | null> {
  const clients = resilientClients();
  return firstReadable(
    clients.map((client) => () => read(client)),
    3,
    async (round) => {
      await sleep(300 * round);
    },
  );
}

/** Who holds this one TEMP right now, lowercase; null only when no provider could be read. */
export async function ownerOfTemp(tokenId: number): Promise<string | null> {
  const owner = await resilientRead((client) =>
    client.readContract({ address: TEMP_CONTRACT as Address, abi: ERC721_ABI, functionName: "ownerOf", args: [BigInt(tokenId)] }),
  );
  return owner ? owner.toLowerCase() : null;
}

/** A transaction's receipt; null when it is not confirmed yet or no provider could be read. */
export async function receiptOf(hash: `0x${string}`): Promise<TransactionReceipt | null> {
  return resilientRead((client) => client.getTransactionReceipt({ hash }));
}
