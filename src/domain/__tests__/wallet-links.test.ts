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
  it("Rabby opens the page in its own browser through go.rabby.io's open-dapp universal link", () => {
    expect(openLinkFor("io.rabby", URL_)).toEqual({ kind: "deeplink", href: `https://go.rabby.io/mobile/?_cmd=open-dapp&dapp=${ENC}` });
  });
  it("no wallet's main action is an install page", () => {
    for (const id of ["io.metamask", "io.rabby", "me.rainbow", "com.coinbase.wallet", "app.phantom", "com.trustwallet.app", "com.okex.wallet"]) {
      const r = openLinkFor(id, URL_);
      expect(r).not.toBeNull();
      if (r?.kind === "deeplink") expect(r.href).not.toMatch(/^https:\/\/rabby\.io|\/download\/?$|apps\.apple\.com/);
    }
  });
});

import { walletConnectLinkFor, WALLETCONNECT_PAIRED } from "@/domain/wallet-links";

describe("WalletConnect pairing links from the Reown registry", () => {
  const wc = "wc:abc@2?relay-protocol=irn&symKey=xyz";
  it("Rabby (native rabby://, no universal) opens rabby://wc?uri=<encoded>", () => {
    expect(walletConnectLinkFor({ native: "rabby://", universal: null }, wc)).toBe(`rabby://wc?uri=${encodeURIComponent(wc)}`);
    expect(WALLETCONNECT_PAIRED).toContain("io.rabby");
  });
  it("prefers a universal link when the registry has one", () => {
    expect(walletConnectLinkFor({ native: "rainbow://", universal: "https://rnbwapp.com" }, wc)).toBe(`https://rnbwapp.com/wc?uri=${encodeURIComponent(wc)}`);
  });
  it("gives no link when the registry has neither", () => {
    expect(walletConnectLinkFor({ native: null, universal: null }, wc)).toBeNull();
  });
});

describe("injectedWalletIdentity", () => {
  it("names Rabby's injected provider even though it also claims MetaMask", async () => {
    const { injectedWalletIdentity } = await import("@/domain/wallet-links");
    expect(injectedWalletIdentity({ isRabby: true, isMetaMask: true })).toEqual({ rdns: "io.rabby", name: "Rabby Wallet" });
  });
  it("gives no name to an unflagged provider or to nothing", async () => {
    const { injectedWalletIdentity } = await import("@/domain/wallet-links");
    expect(injectedWalletIdentity({ isMetaMask: true })).toBeNull();
    expect(injectedWalletIdentity(undefined)).toBeNull();
  });
});

describe("injectedHandoffUrl", () => {
  it("marks the page so the wallet browser starts sign-in, and carries the return path", async () => {
    const { injectedHandoffUrl } = await import("@/domain/wallet-links");
    expect(injectedHandoffUrl("https://tempagency.wtf", "/hire?x=1")).toBe("https://tempagency.wtf/?connect=injected&return=%2Fhire%3Fx%3D1");
  });
  it("drops a return that is not a same-site path", async () => {
    const { injectedHandoffUrl } = await import("@/domain/wallet-links");
    expect(injectedHandoffUrl("https://tempagency.wtf/", "//evil.example")).toBe("https://tempagency.wtf/?connect=injected");
    expect(injectedHandoffUrl("https://tempagency.wtf", "https://evil.example/")).toBe("https://tempagency.wtf/?connect=injected");
    expect(injectedHandoffUrl("https://tempagency.wtf", "/")).toBe("https://tempagency.wtf/?connect=injected");
  });
});

describe("saved Home Screen app helpers", () => {
  it("detects standalone display from matchMedia or navigator.standalone", async () => {
    const { isStandaloneDisplay } = await import("@/domain/wallet-links");
    expect(isStandaloneDisplay({ matchMedia: (q) => ({ matches: q === "(display-mode: standalone)" }) })).toBe(true);
    expect(isStandaloneDisplay({ matchMedia: () => ({ matches: false }), navigator: { standalone: true } })).toBe(true);
    expect(isStandaloneDisplay({ matchMedia: () => ({ matches: false }), navigator: {} })).toBe(false);
  });
  it("brings Rabby forward for a pending request with rabby://wc (no new pairing)", async () => {
    const { walletForegroundLink, RABBY_WC_LINKS } = await import("@/domain/wallet-links");
    expect(walletForegroundLink(RABBY_WC_LINKS)).toBe("rabby://wc");
    expect(walletForegroundLink({ native: null, universal: "https://w.example/app/" })).toBe("https://w.example/app/wc");
  });
  it("keeps a pending pairing for 10 minutes and drops unsafe return paths", async () => {
    const { parsePendingPairing } = await import("@/domain/wallet-links");
    const now = 1_800_000_000_000;
    const raw = (o: object) => JSON.stringify({ rdns: "io.rabby", label: "Rabby Wallet", next: "/hire", at: now, ...o });
    expect(parsePendingPairing(raw({}), now + 9 * 60_000)).toEqual({ rdns: "io.rabby", label: "Rabby Wallet", next: "/hire", at: now });
    expect(parsePendingPairing(raw({}), now + 11 * 60_000)).toBeNull();
    expect(parsePendingPairing(raw({ next: "//evil.example" }), now)?.next).toBeNull();
    expect(parsePendingPairing("not json", now)).toBeNull();
  });
});

describe("injected wallet identity", () => {
  it("names Rabby even though Rabby also sets isMetaMask", async () => {
    const { injectedWalletIdentity } = await import("@/domain/wallet-links");
    expect(injectedWalletIdentity({ isRabby: true, isMetaMask: true })?.rdns).toBe("io.rabby");
  });
  it("names MetaMask only when no other wallet's flag is set", async () => {
    const { injectedWalletIdentity } = await import("@/domain/wallet-links");
    expect(injectedWalletIdentity({ isMetaMask: true })?.rdns).toBe("io.metamask");
    expect(injectedWalletIdentity({ isMetaMask: true, isCoinbaseWallet: true })).toBeNull();
  });
});
