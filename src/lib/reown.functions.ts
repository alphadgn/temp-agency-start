import { createServerFn } from "@tanstack/react-start";

/**
 * Reown (WalletConnect) Explorer lookup: each listed wallet's registered
 * mobile links (`mobile.native`, `mobile.universal`), read with the project's
 * REOWN_PROJECT_ID. Public by design (the Connect dialog shows before sign
 * in) and returns only public registry data. Without the id it says so and
 * the dialog keeps its documented links.
 */

export const LISTED_WALLETS = ["MetaMask", "Coinbase Wallet", "Trust Wallet", "OKX Wallet", "Rainbow", "Phantom", "Rabby"] as const;

export interface RegistryWallet {
  readonly name: string;
  readonly id: string | null;
  readonly native: string | null;
  readonly universal: string | null;
}

export const reownWalletLinks = createServerFn({ method: "GET" }).handler(async (): Promise<{ configured: boolean; wallets: RegistryWallet[]; error: string | null }> => {
  const projectId = process.env["REOWN_PROJECT_ID"];
  if (!projectId) return { configured: false, wallets: [], error: null };
  const wallets: RegistryWallet[] = [];
  let error: string | null = null;
  for (const name of LISTED_WALLETS) {
    try {
      const url = `https://explorer-api.walletconnect.com/v3/wallets?projectId=${encodeURIComponent(projectId)}&search=${encodeURIComponent(name)}&entries=5&page=1`;
      const res = await fetch(url);
      if (!res.ok) {
        error = `Reown Explorer answered ${res.status}`;
        wallets.push({ name, id: null, native: null, universal: null });
        continue;
      }
      const body = (await res.json()) as { listings?: Record<string, { name?: string; id?: string; mobile?: { native?: string | null; universal?: string | null } }> };
      const hit = Object.values(body.listings ?? {}).find((l) => (l.name ?? "").toLowerCase() === name.toLowerCase()) ?? Object.values(body.listings ?? {})[0];
      wallets.push({ name, id: hit?.id ?? null, native: hit?.mobile?.native || null, universal: hit?.mobile?.universal || null });
    } catch {
      error = "Reown Explorer did not answer";
      wallets.push({ name, id: null, native: null, universal: null });
    }
  }
  return { configured: true, wallets, error };
});

/** Registry search names for the wallets that pair over WalletConnect. */
const PAIRED_NAMES: Record<string, string> = { "io.rabby": "Rabby" };

/**
 * What the Connect dialog needs to pair a wallet over WalletConnect: the
 * Reown project id (public by Reown's design; restrict it to this site's
 * domains in the Reown dashboard) and each paired wallet's registry links.
 */
export const reownPairing = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ projectId: string | null; links: Record<string, { native: string | null; universal: string | null }> }> => {
    const projectId = process.env["REOWN_PROJECT_ID"] ?? null;
    if (!projectId) return { projectId: null, links: {} };
    const links: Record<string, { native: string | null; universal: string | null }> = {};
    for (const [rdns, name] of Object.entries(PAIRED_NAMES)) {
      try {
        const res = await fetch(`https://explorer-api.walletconnect.com/v3/wallets?projectId=${encodeURIComponent(projectId)}&search=${encodeURIComponent(name)}&entries=5&page=1`);
        if (!res.ok) continue;
        const body = (await res.json()) as { listings?: Record<string, { name?: string; mobile?: { native?: string | null; universal?: string | null } }> };
        const hit = Object.values(body.listings ?? {}).find((l) => (l.name ?? "").toLowerCase() === name.toLowerCase());
        if (hit && (hit.mobile?.native || hit.mobile?.universal)) links[rdns] = { native: hit.mobile?.native || null, universal: hit.mobile?.universal || null };
      } catch {
        // No registry answer: the dialog keeps the manual steps.
      }
    }
    return { projectId, links };
  },
);
