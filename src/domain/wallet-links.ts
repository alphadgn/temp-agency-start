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
 * - Rabby: no documented link opens a page in Rabby Mobile's browser, and its
 *   WalletConnect mobile link is not in the public registry, so nothing is
 *   invented. Rabby's own instructions are to open its Dapps tab and enter the
 *   address. Source: https://support.rabby.io/hc/en-us/articles/11319249637135-How-to-connect-Dapps
 *   The dialog says exactly that and offers a Copy link button.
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
