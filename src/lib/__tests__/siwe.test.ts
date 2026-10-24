import { beforeAll, describe, expect, it, vi } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createSiweMessage } from "viem/siwe";

const calls: string[] = [];
const usedNonces = new Set<string>();

vi.mock("@/integrations/supabase/client.server", () => {
  const table = () => ({
    update: () => ({ eq: async () => ({ error: null }) }),
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
    upsert: async () => {
      calls.push("wallet_links.upsert");
      return { error: null };
    },
  });
  return {
    supabaseAdmin: {
      from: table,
      rpc: async (_fn: string, args: { _nonce: string }) => {
        const fresh = !usedNonces.has(args._nonce);
        usedNonces.add(args._nonce);
        return { data: fresh, error: null };
      },
      auth: {
        admin: {
          createUser: async ({ email }: { email: string }) => {
            calls.push(`createUser:${email}`);
            return { data: { user: { id: "u1" } }, error: null };
          },
          generateLink: async () => ({
            data: { user: { id: "u1" }, properties: { hashed_token: "hash" } },
            error: null,
          }),
        },
      },
    },
  };
});

beforeAll(() => {
  process.env["SIWE_NONCE_SECRET"] = "test-secret";
});

async function signed(overrides: { domain?: string; nonce?: string; chainId?: number } = {}) {
  const { issueNonce } = await import("@/lib/siwe.server");
  const account = privateKeyToAccount(generatePrivateKey());
  const message = createSiweMessage({
    domain: overrides.domain ?? "temp.example",
    uri: "https://temp.example",
    address: account.address,
    chainId: overrides.chainId ?? 4663,
    nonce: overrides.nonce ?? issueNonce(),
    version: "1",
    issuedAt: new Date(),
  });
  return { account, message, signature: await account.signMessage({ message }) };
}

describe("wallet sign-in", () => {
  it("opens a session for the address that signed", async () => {
    const { signInWithSiwe } = await import("@/lib/siwe.server");
    const { account, message, signature } = await signed();
    const out = await signInWithSiwe(message, signature, ["temp.example"]);
    expect(out).toEqual({ address: account.address.toLowerCase(), tokenHash: "hash" });
    expect(calls).toContain(`createUser:${account.address.toLowerCase()}@wallet.temp-agency.local`);
    expect(calls).toContain("wallet_links.upsert");
  });

  it("refuses a signature from another key", async () => {
    const { signInWithSiwe } = await import("@/lib/siwe.server");
    const a = await signed();
    const b = await signed();
    await expect(signInWithSiwe(a.message, b.signature, ["temp.example"])).rejects.toThrow(
      /does not match/,
    );
  });

  it("refuses a message made for another site", async () => {
    const { signInWithSiwe } = await import("@/lib/siwe.server");
    const { message, signature } = await signed({ domain: "phish.example" });
    await expect(signInWithSiwe(message, signature, ["temp.example"])).rejects.toThrow(
      /phish.example/,
    );
  });

  it("refuses a nonce this server did not issue", async () => {
    const { signInWithSiwe } = await import("@/lib/siwe.server");
    const { message, signature } = await signed({ nonce: "a".repeat(76) });
    await expect(signInWithSiwe(message, signature, ["temp.example"])).rejects.toThrow(/expired/);
  });

  it("refuses a sign-in message that was already used", async () => {
    const { signInWithSiwe } = await import("@/lib/siwe.server");
    const { message, signature } = await signed();
    await signInWithSiwe(message, signature, ["temp.example"]);
    await expect(signInWithSiwe(message, signature, ["temp.example"])).rejects.toThrow(/already used/);
  });

  // WalletConnect wallets sign on a chain they approved, which may not be mainnet.
  it("accepts a plain account's signature on mainnet", async () => {
    const { signInWithSiwe } = await import("@/lib/siwe.server");
    const { account, message, signature } = await signed({ chainId: 1 });
    await expect(signInWithSiwe(message, signature, ["temp.example"])).resolves.toMatchObject({ address: account.address.toLowerCase() });
  });

  it("accepts a plain account's signature on a non-mainnet chain (Arbitrum 42161)", async () => {
    const { signInWithSiwe } = await import("@/lib/siwe.server");
    const { account, message, signature } = await signed({ chainId: 42161 });
    await expect(signInWithSiwe(message, signature, ["temp.example"])).resolves.toMatchObject({ address: account.address.toLowerCase() });
  });

  it("accepts a plain account's signature on a chain with no contract-wallet support", async () => {
    const { signInWithSiwe } = await import("@/lib/siwe.server");
    const { account, message, signature } = await signed({ chainId: 999_999 });
    await expect(signInWithSiwe(message, signature, ["temp.example"])).resolves.toMatchObject({ address: account.address.toLowerCase() });
  });

  it("refuses another key's signature on such a chain, naming the chain", async () => {
    const { signInWithSiwe } = await import("@/lib/siwe.server");
    const a = await signed({ chainId: 999_999 });
    const b = await signed({ chainId: 999_999 });
    await expect(signInWithSiwe(a.message, b.signature, ["temp.example"])).rejects.toThrow(/chain 999999/);
  });
});
