/**
 * Which network a WalletConnect sign-in may use. Pure: no SDK, no DOM.
 *
 * WalletConnect's sign-client (2.x, since required namespaces were deprecated
 * in walletconnect-monorepo PR #6667) sends every requested chain as
 * optional, and a wallet may approve all, some or none of them (WalletConnect
 * Specs, "Namespaces"). Before relaying a request, sign-client checks that
 * the request's chainId is one of the chains in the session's approved
 * *accounts* (`isValidNamespacesChainId`); if not it throws
 * "Missing or invalid. request() chainId: eip155:N". EthereumProvider sends
 * every request on its first configured chain (eip155:1) whatever the wallet
 * approved, so a session without a mainnet account fails exactly that way.
 *
 * The sign-in therefore reads the approved accounts, picks a chain that is in
 * them, and both signs on it and names it in the EIP-4361 message.
 */

export interface SessionNamespace {
  readonly chains?: readonly string[] | undefined;
  readonly accounts?: readonly string[] | undefined;
  readonly methods?: readonly string[] | undefined;
}

export type SessionNamespaces = Readonly<Record<string, SessionNamespace>>;

/** Chains tried first, in order: Ethereum mainnet, then Robinhood Chain. */
export const PREFERRED_SIGN_IN_CHAINS = [1, 4663] as const;

/** `eip155:<chain>:<address>` → chain id, else null. */
function chainOfAccount(account: string): number | null {
  const parts = account.split(":");
  if (parts.length !== 3 || parts[0] !== "eip155" || !/^0x[0-9a-fA-F]{40}$/.test(parts[2] ?? "")) return null;
  const id = Number(parts[1]);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** EVM chains the wallet approved an account on: the same set sign-client checks a request against. */
export function approvedEip155Chains(namespaces: SessionNamespaces | null | undefined): number[] {
  const out = new Set<number>();
  for (const ns of Object.values(namespaces ?? {})) {
    for (const account of ns.accounts ?? []) {
      const id = chainOfAccount(account);
      if (id !== null) out.add(id);
    }
  }
  return [...out];
}

/** The chains a wallet listed in `chains`, for the log line (may differ from the accounts). */
export function listedEip155Chains(namespaces: SessionNamespaces | null | undefined): string[] {
  const out = new Set<string>();
  for (const [key, ns] of Object.entries(namespaces ?? {})) {
    if (key.startsWith("eip155:")) out.add(key);
    for (const c of ns.chains ?? []) if (c.startsWith("eip155:")) out.add(c);
  }
  return [...out];
}

/** Mainnet when approved, else Robinhood Chain, else the first approved chain; null when none. */
export function pickSignInChain(approved: readonly number[]): number | null {
  for (const id of PREFERRED_SIGN_IN_CHAINS) if (approved.includes(id)) return id;
  return approved[0] ?? null;
}

/** Addresses the session holds on one chain (lower-case, de-duplicated). */
export function accountsOnChain(namespaces: SessionNamespaces | null | undefined, chainId: number): string[] {
  const out = new Set<string>();
  for (const ns of Object.values(namespaces ?? {})) {
    for (const account of ns.accounts ?? []) {
      if (chainOfAccount(account) === chainId) out.add((account.split(":")[2] ?? "").toLowerCase());
    }
  }
  return [...out];
}

/** Whether the session lets this method be relayed to the wallet at all. */
export function sessionAllowsMethod(namespaces: SessionNamespaces | null | undefined, method: string): boolean {
  return Object.values(namespaces ?? {}).some((ns) => (ns.methods ?? []).includes(method));
}

/** Plain words for the approved networks: "eip155:1, eip155:42161". */
export function describeApproved(namespaces: SessionNamespaces | null | undefined): string {
  const chains = approvedEip155Chains(namespaces).map((id) => `eip155:${id}`);
  return chains.length ? chains.join(", ") : "no Ethereum account at all";
}
