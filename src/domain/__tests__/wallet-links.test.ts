import { describe, expect, it } from "vitest";
import { openLinkFor } from "../wallet-links";

const URL_ = "https://tempagency.wtf/dashboard?x=1";
const ENC = encodeURIComponent(URL_);

describe("openLinkFor", () => {
  it("MetaMask opens the page in its browser", () => {
    expect(openLinkFor("io.metamask", URL_)).toEqual({ kind: "deeplink", href: "https://metamask.app.link/dapp/tempagency.wtf/dashboard?x=1" });
  });
  it("Coinbase Wallet", () => {
    expect(openLinkFor("com.coinbase.wallet", URL_)).toEqual({ kind: "deeplink", href: `https://go.cb-w.com/dapp?cb_url=${ENC}` });
  });
  it("Trust Wallet", () => {
    expect(openLinkFor("com.trustwallet.app", URL_)).toEqual({ kind: "deeplink", href: `https://link.trustwallet.com/open_url?coin_id=60&url=${ENC}` });
  });
  it("OKX is encoded twice", () => {
    expect(openLinkFor("com.okex.wallet", URL_)).toEqual({
      kind: "deeplink",
      href: "https://web3.okx.com/download?deeplink=okx%3A%2F%2Fwallet%2Fdapp%2Furl%3FdappUrl%3Dhttps%253A%252F%252Ftempagency.wtf%252Fdashboard%253Fx%253D1",
    });
  });
  it("Rainbow", () => {
    expect(openLinkFor("me.rainbow", URL_)).toEqual({ kind: "deeplink", href: `rainbow://dapp?url=${ENC}` });
  });
  it("Phantom uses phantom.com", () => {
    expect(openLinkFor("app.phantom", URL_)).toEqual({ kind: "deeplink", href: `https://phantom.com/ul/browse/${ENC}?ref=https%3A%2F%2Ftempagency.wtf` });
  });
  it("Rabby has no documented link, so it explains the manual way instead of guessing", () => {
    const r = openLinkFor("io.rabby", URL_);
    expect(r?.kind).toBe("manual");
    expect(r?.kind === "manual" && r.steps).toContain(URL_);
  });
  it("no wallet's main action is an install page", () => {
    for (const id of ["io.metamask", "io.rabby", "me.rainbow", "com.coinbase.wallet", "app.phantom", "com.trustwallet.app", "com.okex.wallet"]) {
      const r = openLinkFor(id, URL_);
      expect(r).not.toBeNull();
      if (r?.kind === "deeplink") expect(r.href).not.toMatch(/rabby\.io|\/download\/?$|apps\.apple\.com/);
    }
  });
});
