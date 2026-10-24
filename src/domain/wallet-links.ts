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
 * - Rabby: no documented link opens a page in Rabby Mobile's browser. Reown's
 *   Explorer lists Rabby (id 18388be9...) with mobile.native "rabby://" and no
 *   universal link, so "Open in Rabby" pairs over WalletConnect: the pairing
 *   URI is handed to `rabby://wc?uri=<encoded uri>` (`walletConnectLinkFor`),
 *   which opens the installed app. When the Reown project id is not set, the
 *   dialog keeps Rabby's own instructions (open its Dapps tab and enter the
 *   address. Source: https://support.rabby.io/hc/en-us/articles/11319249637135-How-to-connect-Dapps).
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
      return { kind: "manual", steps: `Rabby can't be opened from this page. Open Rabby, tap Dapps, and visit ${full}` };
    default:
      return null;
  }
}

/** Wallets that pair over WalletConnect because they have no documented dapp-browser link. */
export const WALLETCONNECT_PAIRED = ["io.rabby"] as const;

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

/**
 * Names a legacy injected provider (`window.ethereum`) that did not announce
 * itself over EIP-6963. Rabby's in-app browser sets `isRabby`; it is checked
 * first because Rabby also sets `isMetaMask` for compatibility. Null when the
 * provider gives no name: the dialog then shows a plain "Browser wallet".
 */
export function injectedWalletIdentity(eth: unknown): { readonly rdns: string; readonly name: string } | null {
  if (!eth || typeof eth !== "object") return null;
  const flags = eth as Record<string, unknown>;
  if (flags["isRabby"] === true) return { rdns: "io.rabby", name: "Rabby Wallet" };
  return null;
}
