import { describe, expect, it } from "vitest";

import { accountsOnChain, approvedEip155Chains, describeApproved, pickSignInChain, sessionAllowsMethod } from "@/domain/wc-session";

const A = "0x01ba000000000000000000000000000000008cef";

describe("WalletConnect sign-in chain", () => {
  it("signs on mainnet when the wallet approved a mainnet account", () => {
    const ns = { eip155: { chains: ["eip155:1", "eip155:4663"], accounts: [`eip155:1:${A}`, `eip155:4663:${A}`], methods: ["personal_sign"] } };
    expect(approvedEip155Chains(ns)).toEqual([1, 4663]);
    expect(pickSignInChain(approvedEip155Chains(ns))).toBe(1);
    expect(accountsOnChain(ns, 1)).toEqual([A]);
  });

  it("signs on the approved chain when the wallet approved only a non-mainnet chain", () => {
    const ns = { eip155: { chains: ["eip155:42161"], accounts: [`eip155:42161:${A}`], methods: ["personal_sign"] } };
    expect(pickSignInChain(approvedEip155Chains(ns))).toBe(42161);
    expect(accountsOnChain(ns, 1)).toEqual([]);
    expect(accountsOnChain(ns, 42161)).toEqual([A]);
  });

  it("prefers Robinhood Chain over other chains when mainnet is missing", () => {
    expect(pickSignInChain([8453, 4663])).toBe(4663);
  });

  it("reads chains from accounts, as WalletConnect checks requests, not from the chains list", () => {
    const ns = { eip155: { chains: ["eip155:1"], accounts: [`eip155:10:${A}`], methods: ["personal_sign"] } };
    expect(approvedEip155Chains(ns)).toEqual([10]);
    expect(pickSignInChain(approvedEip155Chains(ns))).toBe(10);
  });

  it("has no chain when the wallet approved no account", () => {
    const ns = { eip155: { chains: ["eip155:1"], accounts: [], methods: ["personal_sign"] } };
    expect(pickSignInChain(approvedEip155Chains(ns))).toBeNull();
    expect(describeApproved(ns)).toBe("no Ethereum account at all");
  });

  it("knows whether personal_sign was approved", () => {
    expect(sessionAllowsMethod({ eip155: { methods: ["eth_sendTransaction"] } }, "personal_sign")).toBe(false);
    expect(sessionAllowsMethod({ eip155: { methods: ["personal_sign"] } }, "personal_sign")).toBe(true);
  });
});
