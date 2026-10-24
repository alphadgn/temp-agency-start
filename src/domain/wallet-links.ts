/**
 * How the Connect dialog opens this page inside a phone wallet's own browser.
 * Pure: no DOM.
 *
 * iOS web pages cannot tell whether an app is installed, so the dialog never
 * guesses "Install". Every wallet's main button is "Open in <wallet>"; the
 * install page is only ever a small secondary link.
 *
 * Link formats, one per wallet, with the source each was checked against:
 *
 * - MetaMask: `https://metamask.app.link/dapp/<host + path + query + hash>`
 *   (no scheme, not encoded). Source: https://metamask.github.io/metamask-deeplinks/
 * - Coinbase Wallet: `https://go.cb-w.com/dapp?cb_url=<encoded url>`.
 *   Source: https://docs.cloud.coinbase.com/wallet-sdk/docs/deep-link-into-dapp-browser
 * - Trust Wallet: `https://link.trustwallet.com/open_url?coin_id=60&url=<encoded url>`.
 *   Source: https://developer.trustwallet.com/developer/develop-for-trust/deeplinking
 * - OKX Wallet: universal link `https://web3.okx.com/download?deeplink=<encoded
 *   okx://wallet/dapp/url?dappUrl=<encoded url>>` (encoded twice).
 *   Source: https://web3.okx.com/onchainos/docs/waas/app-universal-link
 * - Rainbow: `rainbow://dapp?url=<encoded url>`. Source: Rainbow's own deep link
 *   handler, https://github.com/rainbow-me/rainbow/blob/develop/src/handlers/deeplinks.ts
 * - Phantom: `https://phantom.com/ul/browse/<encoded url>?ref=<encoded origin>`.
 *   Source: https://docs.phantom.com/phantom-deeplinks/other-methods/browse
 * - Rabby Mobile: `https://go.rabby.io/mobile/?_cmd=open-dapp&dapp=<encoded url>`.
 *   Rabby's help centre documents only the manual way (Dapps tab, enter the
 *   address: https://support.rabby.io/hc/en-us/articles/11319249637135-How-to-connect-Dapps).
 *   The link is taken from Rabby Mobile's open source app, not guessed:
 *   go.rabby.io/.well-known/apple-app-site-association routes `/mobile/*` to
 *   com.debank.rabby-mobile, and `parseActionAndProcessLink` in
 *   apps/mobile/src/hooks/universalLink.ts opens `dapp` in a new browser tab
 *   for `_cmd=open-dapp` (https://github.com/RabbyHub/rabby-mobile).
 *   The same file pairs over WalletConnect for `rabby://wc?uri=<wc: uri>`
 *   (added June 2026, PR #1855): the "Use WalletConnect instead" path.
 *   Inside its browser Rabby sets `window.ethereum` and `window.rabby`
 *   (flags `isRabby`, `isMetaMask`), fires `ethereum#initialized`, and
 *   announces EIP-6963 rdns `io.rabby` (packages/providers, inpage-bridge).
 */

export type WalletOpen =
  | { readonly kind: "deeplink"; readonly href: string }
  | { readonly kind: "manual"; readonly steps: string };

export function openLinkFor(walletId: string, dappUrl: string): WalletOpen | null {
  let url: URL;
  try {
    url = new URL(dappUrl);
  } catch {
    return null;
  }
  const full = url.toString();
  const enc = encodeURIComponent(full);
  switch (walletId) {
    case "io.metamask":
      return { kind: "deeplink", href: `https://metamask.app.link/dapp/${url.host}${url.pathname}${url.search}${url.hash}` };
    case "com.coinbase.wallet":
      return { kind: "deeplink", href: `https://go.cb-w.com/dapp?cb_url=${enc}` };
    case "com.trustwallet.app":
      return { kind: "deeplink", href: `https://link.trustwallet.com/open_url?coin_id=60&url=${enc}` };
    case "com.okex.wallet":
      return { kind: "deeplink", href: `https://web3.okx.com/download?deeplink=${encodeURIComponent(`okx://wallet/dapp/url?dappUrl=${enc}`)}` };
    case "me.rainbow":
      return { kind: "deeplink", href: `rainbow://dapp?url=${enc}` };
    case "app.phantom":
      return { kind: "deeplink", href: `https://phantom.com/ul/browse/${enc}?ref=${encodeURIComponent(url.origin)}` };
    case "io.rabby":
      return { kind: "deeplink", href: `https://go.rabby.io/mobile/?_cmd=open-dapp&dapp=${enc}` };
    default:
      return null;
  }
}

/** Wallets whose app also pairs over a WalletConnect deep link: offered as "Use WalletConnect instead". */
export const WALLETCONNECT_PAIRED = ["io.rabby"] as const;

/**
 * The page a wallet app is asked to open: the front page with a marker that
 * starts the injected-provider sign-in by itself, then on to `returnPath`.
 */
export function injectedHandoffUrl(origin: string, returnPath: string | null): string {
  const base = `${origin.replace(/\/+$/, "")}/?connect=injected`;
  const ret = typeof returnPath === "string" && returnPath.startsWith("/") && !returnPath.startsWith("//") && returnPath !== "/" ? returnPath : null;
  return ret ? `${base}&return=${encodeURIComponent(ret)}` : base;
}

/**
 * The WalletConnect deep link for a registry entry: the universal link when
 * there is one (`<universal>/wc?uri=`), else the native scheme
 * (`<native>wc?uri=`). Null when the registry gives neither.
 */
export function walletConnectLinkFor(links: { readonly native: string | null; readonly universal: string | null }, wcUri: string): string | null {
  const enc = encodeURIComponent(wcUri);
  if (links.universal) return `${links.universal.replace(/\/+$/, "")}/wc?uri=${enc}`;
  if (links.native) {
    const n = links.native;
    const base = n.endsWith("://") ? n : n.includes("://") ? `${n.replace(/\/+$/, "")}/` : `${n.replace(/:+$/, "")}://`;
    return `${base}wc?uri=${enc}`;
  }
  return null;
}

/** Flags other wallets set next to `isMetaMask` for compatibility. */
const NOT_METAMASK = ["isRabby", "isCoinbaseWallet", "isTrust", "isTrustWallet", "isPhantom", "isOkxWallet", "isOKExWallet", "isRainbow", "isBraveWallet", "isZerion", "isFrame"] as const;

/**
 * Names a legacy injected provider (`window.ethereum`) that did not announce
 * itself over EIP-6963. Rabby's in-app browser sets `isRabby`; it is checked
 * first because Rabby also sets `isMetaMask` for compatibility, so a provider
 * counts as MetaMask only when no other wallet's flag is set. Null when the
 * provider gives no name: the dialog then shows a plain "Browser wallet".
 */
export function injectedWalletIdentity(eth: unknown): { readonly rdns: string; readonly name: string } | null {
  if (!eth || typeof eth !== "object") return null;
  const flags = eth as Record<string, unknown>;
  if (flags["isRabby"] === true) return { rdns: "io.rabby", name: "Rabby Wallet" };
  if (flags["isMetaMask"] === true && !NOT_METAMASK.some((f) => flags[f] === true)) return { rdns: "io.metamask", name: "MetaMask" };
  return null;
}

/**
 * Rabby Mobile's WalletConnect links, from its own app code (no developer
 * doc covers them): `rabby://wc?uri=<wc: uri>` pairs (any link with a
 * `uri=wc:...` parameter, `parseWalletConnectUriFromLink`), and `rabby://wc`
 * with no uri brings Rabby forward for a pending request
 * (`isWalletConnectRedirectLink`). Added in rabby-mobile PR #1855 (June 2026),
 * so an older Rabby build ignores them. Used when the Reown registry has no
 * links for Rabby.
 */
export const RABBY_WC_LINKS = { native: "rabby://", universal: null } as const;

/** The link that brings a paired wallet forward to answer a pending request (no new pairing). */
export function walletForegroundLink(links: { readonly native: string | null; readonly universal: string | null }): string | null {
  if (links.universal) return `${links.universal.replace(/\/+$/, "")}/wc`;
  if (links.native) {
    const n = links.native;
    const base = n.endsWith("://") ? n : n.includes("://") ? `${n.replace(/\/+$/, "")}/` : `${n.replace(/:+$/, "")}://`;
    return `${base}wc`;
  }
  return null;
}

/**
 * True when the site runs as a saved Home Screen app (its own storage, apart
 * from Safari and from any wallet's browser).
 */
export function isStandaloneDisplay(env: {
  readonly matchMedia?: ((query: string) => { readonly matches: boolean }) | undefined;
  readonly navigator?: { readonly standalone?: boolean } | undefined;
}): boolean {
  try {
    if (env.matchMedia?.("(display-mode: standalone)").matches) return true;
  } catch {
    /* no matchMedia: fall through */
  }
  return env.navigator?.standalone === true;
}

/** A WalletConnect sign-in that left for the wallet app and has to be finished on return. */
export interface PendingPairing {
  readonly rdns: string;
  readonly label: string;
  readonly next: string | null;
  readonly at: number;
}

/** Pending pairings older than this are dropped: the sign-in nonce has expired by then. */
export const PENDING_PAIRING_TTL_MS = 10 * 60 * 1000;

export function parsePendingPairing(raw: string | null, now: number): PendingPairing | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<PendingPairing>;
    if (typeof v.rdns !== "string" || typeof v.label !== "string" || typeof v.at !== "number") return null;
    if (now - v.at > PENDING_PAIRING_TTL_MS || v.at > now + 60_000) return null;
    const next = typeof v.next === "string" && v.next.startsWith("/") && !v.next.startsWith("//") ? v.next : null;
    return { rdns: v.rdns, label: v.label.slice(0, 60), next, at: v.at };
  } catch {
    return null;
  }
}
