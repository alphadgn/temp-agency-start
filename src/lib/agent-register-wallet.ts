import { TEMP_CHAIN_ID, TEMP_CHAIN_NAME, TEMP_EXPLORER } from "@/domain/chain";
import { registerTransaction } from "@/domain/agent-registry";

/**
 * The one place the app asks a wallet to send a transaction: registering an
 * agent identity (owner decision 2026-12-20). Browser only, called from a
 * click. It uses a wallet installed in this browser; it never signs a trade.
 */

interface Eip1193 {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

const CHAIN_HEX = `0x${TEMP_CHAIN_ID.toString(16)}`;
const RPC_URL = "https://rpc.mainnet.chain.robinhood.com";

export class NoBrowserWallet extends Error {}

function discover(): Promise<Eip1193[]> {
  return new Promise((resolve) => {
    const found: Eip1193[] = [];
    const onAnnounce = (event: Event) => {
      const provider = (event as CustomEvent<{ provider?: Eip1193 }>).detail?.provider;
      if (provider && !found.includes(provider)) found.push(provider);
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    window.setTimeout(() => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      const legacy = (window as unknown as { ethereum?: Eip1193 }).ethereum;
      if (legacy && !found.includes(legacy)) found.push(legacy);
      resolve(found);
    }, 350);
  });
}

async function accountsOf(provider: Eip1193, method: "eth_accounts" | "eth_requestAccounts"): Promise<string[]> {
  try {
    const accounts = (await provider.request({ method })) as string[] | undefined;
    return (accounts ?? []).map((a) => a.toLowerCase());
  } catch {
    return [];
  }
}

/** Sends the adapter registration (see `registrationCall`) from the wallet that holds the TEMP and returns the transaction hash. */
export async function sendAgentRegistration(tokenId: number, linkedWallets: readonly string[]): Promise<string> {
  const providers = await discover();
  if (providers.length === 0)
    throw new NoBrowserWallet("No wallet was found in this browser. Use the manual steps below instead.");
  const linked = new Set(linkedWallets.map((w) => w.toLowerCase()));

  let chosen: { provider: Eip1193; from: string } | null = null;
  for (const method of ["eth_accounts", "eth_requestAccounts"] as const) {
    for (const provider of providers) {
      const from = (await accountsOf(provider, method)).find((a) => linked.has(a));
      if (from) {
        chosen = { provider, from };
        break;
      }
    }
    if (chosen) break;
  }
  if (!chosen)
    throw new Error("The wallet in this browser is not on an address you signed in with. Switch to that address in your wallet and try again.");

  const { provider, from } = chosen;
  const current = String(await provider.request({ method: "eth_chainId" })).toLowerCase();
  if (current !== CHAIN_HEX) {
    try {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] });
    } catch (e) {
      if ((e as { code?: number }).code !== 4902) throw new Error(`Your wallet did not switch to ${TEMP_CHAIN_NAME}. Nothing was sent.`);
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: CHAIN_HEX,
            chainName: TEMP_CHAIN_NAME,
            nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
            rpcUrls: [RPC_URL],
            blockExplorerUrls: [TEMP_EXPLORER],
          },
        ],
      });
    }
  }
  try {
    return String(await provider.request({ method: "eth_sendTransaction", params: [registerTransaction(tokenId, from)] }));
  } catch (e) {
    if ((e as { code?: number }).code === 4001) throw new Error("You declined the transaction in your wallet. Nothing was sent.");
    throw new Error("Your wallet did not send the transaction. Nothing was registered.");
  }
}
