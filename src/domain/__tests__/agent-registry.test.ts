import { describe, expect, it } from "vitest";
import { decodeEventLog, encodeAbiParameters, encodeEventTopics, encodeFunctionData } from "viem";

import {
  ADAPTER_ABI,
  AGENT_ADAPTER,
  IDENTITY_REGISTRY,
  REGISTRY_ABI,
  agentAccess,
  agentOrderProblem,
  agentTradingAuthority,
  commissionProblem,
  agentCard,
  agentCardUri,
  agentStates,
  firstReadable,
  checkRegistration,
  adapterBindingProblem,
  directoryListing,
  registerTransaction,
  registrationCall,
  normalizeAgentConfig,
  validTokenId,
  type ReceiptLike,
} from "@/domain/agent-registry";
import { TEMP_CONTRACT } from "@/domain/chain";

const HOLDER = "0x6d52f0cc195064e8450c30c1fb9ca2a5506c50e0";
const OTHER = "0x1111111111111111111111111111111111111111";

function receipt(uri: string, owner: string, over: Partial<ReceiptLike> = {}, address: string = IDENTITY_REGISTRY): ReceiptLike {
  const topics = encodeEventTopics({ abi: REGISTRY_ABI, eventName: "Registered", args: { agentId: 28432n, owner: owner as `0x${string}` } });
  const data = encodeAbiParameters([{ type: "string" }], [uri]);
  return { status: "success", logs: [{ address, topics: topics as string[], data }], ...over };
}

describe("agent registration check", () => {
  it("accepts a registration of this TEMP's card by the holder's own wallet", () => {
    const r = checkRegistration({ receipt: receipt(agentCardUri(42), HOLDER), tokenId: 42, wallets: [HOLDER.toUpperCase().replace("0X", "0x")] });
    expect(r).toEqual({ ok: true, agentId: 28432n, owner: HOLDER, via: "identity" });
  });
  it("refuses a registration made by a wallet that is not signed in (unauthorized)", () => {
    expect(checkRegistration({ receipt: receipt(agentCardUri(42), OTHER), tokenId: 42, wallets: [HOLDER] }).ok).toBe(false);
  });
  it("refuses a registration of another TEMP's card", () => {
    expect(checkRegistration({ receipt: receipt(agentCardUri(43), HOLDER), tokenId: 42, wallets: [HOLDER] }).ok).toBe(false);
  });
  it("refuses a reverted transaction", () => {
    expect(checkRegistration({ receipt: receipt(agentCardUri(42), HOLDER, { status: "reverted" }), tokenId: 42, wallets: [HOLDER] }).ok).toBe(false);
  });
  it("refuses the same event emitted by any contract other than the registry", () => {
    expect(checkRegistration({ receipt: receipt(agentCardUri(42), HOLDER, {}, OTHER), tokenId: 42, wallets: [HOLDER] }).ok).toBe(false);
  });
  it("refuses token ids outside 1 to 2222", () => {
    for (const id of [0, 2223, -1, 1.5]) {
      expect(validTokenId(id)).toBe(false);
      expect(checkRegistration({ receipt: receipt(agentCardUri(id), HOLDER), tokenId: id, wallets: [HOLDER] }).ok).toBe(false);
    }
    expect(validTokenId(1)).toBe(true);
    expect(validTokenId(2222)).toBe(true);
  });
});

/** A registration through the adapter: the identity is minted to the adapter and the adapter binds it to the token. */
function adapterReceipt(opts: {
  tokenId: number;
  registrant: string;
  uri?: string;
  nft?: string;
  standard?: number;
  identityOwner?: string;
  adapterAddress?: string;
}): ReceiptLike {
  const agentId = 28490n;
  const registered = encodeEventTopics({
    abi: REGISTRY_ABI,
    eventName: "Registered",
    args: { agentId, owner: (opts.identityOwner ?? AGENT_ADAPTER) as `0x${string}` },
  });
  const bound = encodeEventTopics({
    abi: ADAPTER_ABI,
    eventName: "AgentBound",
    args: { agentId, standard: opts.standard ?? 0, nft: (opts.nft ?? TEMP_CONTRACT) as `0x${string}` },
  });
  return {
    status: "success",
    logs: [
      { address: IDENTITY_REGISTRY, topics: registered as string[], data: encodeAbiParameters([{ type: "string" }], [opts.uri ?? agentCardUri(opts.tokenId)]) },
      {
        address: opts.adapterAddress ?? AGENT_ADAPTER,
        topics: bound as string[],
        data: encodeAbiParameters([{ type: "uint256" }, { type: "address" }], [BigInt(opts.tokenId), opts.registrant as `0x${string}`]),
      },
    ],
  };
}

describe("registration through the agent adapter", () => {
  it("sends the wallet transaction to the adapter, not the identity registry, binding this TEMP", () => {
    const tx = registerTransaction(25, HOLDER);
    expect(tx.to).toBe(AGENT_ADAPTER);
    expect(tx.to.toLowerCase()).not.toBe(IDENTITY_REGISTRY.toLowerCase());
    expect(tx.data).toBe(
      encodeFunctionData({ abi: ADAPTER_ABI, functionName: "register", args: [0, TEMP_CONTRACT, 25n, "https://tempagency.wtf/api/public/agents/25/card"] }),
    );
    expect(tx.data.startsWith("0xb68ca002")).toBe(true);
  });
  it("gives the manual steps the same contract and arguments as the wallet transaction", () => {
    const call = registrationCall(25);
    expect(call.target).toBe(registerTransaction(25, HOLDER).to);
    expect(call.data).toBe(registerTransaction(25, HOLDER).data);
    expect(call.args.map((a) => a.value)).toEqual(["0", TEMP_CONTRACT, "25", agentCardUri(25)]);
  });
  it("encodes the call exactly as a real adapter registration on Robinhood Chain", () => {
    // Transaction 0x0a837ccb95b847cdb6b943776a424d8cd92c6ddaad374bff4ffae5aea976d54e, read from the chain on 2026-12-21.
    const real =
      "0xb68ca0020000000000000000000000000000000000000000000000000000000000000000000000000000000000000000c3d6bfb054dff40023c7d254924d46d6be1d49d7000000000000000000000000000000000000000000000000000000000000024f0000000000000000000000000000000000000000000000000000000000000080000000000000000000000000000000000000000000000000000000000000003e68747470733a2f2f6177616b656e65642e66756e2f6167656e74732f323436313233666634363165346530652f726567697374726174696f6e2e6a736f6e0000";
    expect(
      encodeFunctionData({
        abi: ADAPTER_ABI,
        functionName: "register",
        args: [0, "0xc3d6bfb054dff40023c7d254924d46d6be1d49d7", 591n, "https://awakened.fun/agents/246123ff461e4e0e/registration.json"],
      }),
    ).toBe(real);
  });
  it("reads the adapter's real binding event", () => {
    // The adapter log of the same transaction.
    const decoded = decodeEventLog({
      abi: ADAPTER_ABI,
      eventName: "AgentBound",
      topics: [
        "0x1cb39fc13e08b8994b5bc1afdfe2cc88d223e5e855bfafa4b959fcdf8025664c",
        "0x0000000000000000000000000000000000000000000000000000000000006a26",
        "0x0000000000000000000000000000000000000000000000000000000000000000",
        "0x000000000000000000000000c3d6bfb054dff40023c7d254924d46d6be1d49d7",
      ],
      data: "0x000000000000000000000000000000000000000000000000000000000000024f000000000000000000000000b0c8ecfe0d07af7b07129aac7a6af13a1a434e71",
    });
    expect(decoded.args.agentId).toBe(27174n);
    expect(decoded.args.standard).toBe(0);
    expect(decoded.args.nft.toLowerCase()).toBe("0xc3d6bfb054dff40023c7d254924d46d6be1d49d7");
    expect(decoded.args.tokenId).toBe(591n);
    expect(decoded.args.registrant.toLowerCase()).toBe("0xb0c8ecfe0d07af7b07129aac7a6af13a1a434e71");
  });
  it("accepts an adapter registration of this TEMP by the holder's wallet", () => {
    expect(checkRegistration({ receipt: adapterReceipt({ tokenId: 25, registrant: HOLDER }), tokenId: 25, wallets: [HOLDER] })).toEqual({
      ok: true,
      agentId: 28490n,
      owner: HOLDER,
      via: "adapter",
    });
  });
  it("refuses an adapter registration of another TEMP, another collection or another token standard", () => {
    const check = (receipt: ReceiptLike) => checkRegistration({ receipt, tokenId: 25, wallets: [HOLDER] }).ok;
    expect(check(adapterReceipt({ tokenId: 26, registrant: HOLDER, uri: agentCardUri(25) }))).toBe(false);
    expect(check(adapterReceipt({ tokenId: 25, registrant: HOLDER, nft: OTHER }))).toBe(false);
    expect(check(adapterReceipt({ tokenId: 25, registrant: HOLDER, standard: 1 }))).toBe(false);
  });
  it("refuses an adapter registration sent by a wallet that is not signed in", () => {
    expect(checkRegistration({ receipt: adapterReceipt({ tokenId: 25, registrant: OTHER }), tokenId: 25, wallets: [HOLDER] }).ok).toBe(false);
  });
  it("refuses an adapter registration with a different agent card or an identity the adapter does not hold", () => {
    const check = (receipt: ReceiptLike) => checkRegistration({ receipt, tokenId: 25, wallets: [HOLDER] }).ok;
    expect(check(adapterReceipt({ tokenId: 25, registrant: HOLDER, uri: "https://example.org/card" }))).toBe(false);
    expect(check(adapterReceipt({ tokenId: 25, registrant: HOLDER, identityOwner: OTHER }))).toBe(false);
  });
  it("does not treat the binding event from another contract as an adapter registration", () => {
    const r = checkRegistration({ receipt: adapterReceipt({ tokenId: 25, registrant: HOLDER, adapterAddress: OTHER }), tokenId: 25, wallets: [HOLDER] });
    expect(r.ok).toBe(false);
  });
  it("records an adapter registration only when the adapter holds the identity and shows it bound to this TEMP", () => {
    const binding = { standard: 0, nft: TEMP_CONTRACT, tokenId: 25n };
    expect(adapterBindingProblem({ tokenId: 25, identityOwner: AGENT_ADAPTER.toLowerCase(), binding })).toBeNull();
    expect(adapterBindingProblem({ tokenId: 25, identityOwner: HOLDER, binding })).not.toBeNull();
    expect(adapterBindingProblem({ tokenId: 25, identityOwner: AGENT_ADAPTER, binding: { ...binding, tokenId: 26n } })).not.toBeNull();
    expect(adapterBindingProblem({ tokenId: 25, identityOwner: AGENT_ADAPTER, binding: { ...binding, nft: OTHER } })).not.toBeNull();
    expect(adapterBindingProblem({ tokenId: 25, identityOwner: AGENT_ADAPTER, binding: { ...binding, standard: 1 } })).not.toBeNull();
  });
  it("says only an adapter registration is visible to agent directories", () => {
    expect(directoryListing("adapter").listed).toBe(true);
    expect(directoryListing("identity").listed).toBe(false);
  });
});

describe("agent access", () => {
  it("is the holder only while one of their wallets owns the TEMP", () => {
    expect(agentAccess(HOLDER, [HOLDER])).toBe("owner");
    expect(agentAccess(OTHER, [HOLDER])).toBe("not_owner");
  });
  it("fails closed when the owner cannot be read", () => {
    expect(agentAccess(null, [HOLDER])).toBe("unknown");
  });
});

describe("agent setup", () => {
  it("drops unknown permissions, so a trading permission can never be stored", () => {
    const r = normalizeAgentConfig(7, { name: " Ada ", role: "copilot", model: "agency_default", personality: "", permissions: { alerts: true, place_trades: true } });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.config.name).toBe("Ada");
      expect(r.config.permissions).toEqual({ market_reviews: false, signal_data: false, work_record: false, alerts: true });
    }
  });
  it("refuses an empty name, an unknown role and an unknown model", () => {
    expect(normalizeAgentConfig(7, { name: "", role: "copilot", model: "agency_default" }).ok).toBe(false);
    expect(normalizeAgentConfig(7, { name: "A", role: "trader", model: "agency_default" }).ok).toBe(false);
    expect(normalizeAgentConfig(7, { name: "A", role: "copilot", model: "other" }).ok).toBe(false);
  });
});

describe("agent status", () => {
  it("keeps registration and activation separate", () => {
    expect(agentStates({ binding: null, session: null })).toEqual({ registration: "unregistered", activation: "not_set_up" });
    expect(agentStates({ binding: { mine: true }, session: null })).toEqual({ registration: "registered", activation: "not_set_up" });
    expect(agentStates({ binding: { mine: true }, session: { status: "active" } })).toEqual({ registration: "registered", activation: "active" });
  });
  it("never shows a previous holder's activation to the new holder", () => {
    expect(agentStates({ binding: { mine: false }, session: { status: "active" } })).toEqual({ registration: "previous_holder", activation: "not_set_up" });
  });
});

describe("public agent card", () => {
  it("names the TEMP and the registry and nothing about a holder", () => {
    const card = agentCard(42, 28432, null);
    expect(card.name).toBe("TEMP #42");
    expect(card.registrations).toEqual([{ agentId: 28432, agentRegistry: `eip155:4663:${IDENTITY_REGISTRY}` }]);
    expect(JSON.stringify(card)).not.toContain(HOLDER);
    expect(agentCard(42, null, null).registrations).toEqual([]);
  });
});

describe("chain reads that a holder is waiting on", () => {
  const fail = () => Promise.reject(new Error("rpc dropped"));
  it("uses the second provider when the first drops the read", async () => {
    expect(await firstReadable([fail, () => Promise.resolve(HOLDER)], 3, async () => {})).toBe(HOLDER);
  });
  it("asks again after a round where every provider failed", async () => {
    let calls = 0;
    const flaky = () => (++calls < 3 ? fail() : Promise.resolve(HOLDER));
    expect(await firstReadable([flaky], 3, async () => {})).toBe(HOLDER);
  });
  it("is unreadable only when every provider failed every round", async () => {
    const pauses: number[] = [];
    expect(await firstReadable([fail, fail], 3, async (round) => void pauses.push(round))).toBeNull();
    expect(pauses).toEqual([1, 2]);
  });
});

describe("agent trading authority: zero unless commissioned by the owner", () => {
  const active = { registered: true, status: "active", commissioned: false };
  const order = { environment: "live", side: "buy", decidedBy: "auto", tempId: 25 } as const;

  it("gives a registered, active agent zero authority until the owner commissions it", () => {
    expect(agentTradingAuthority(active).level).toBe("none");
    expect(agentTradingAuthority({ ...active, commissioned: true }).level).toBe("commissioned");
  });

  it("gives no authority to an agent that is not active, even with a commission recorded", () => {
    expect(agentTradingAuthority({ registered: true, status: "suspended", commissioned: true }).level).toBe("none");
    expect(agentTradingAuthority({ registered: true, status: "configured", commissioned: true }).level).toBe("none");
    expect(agentTradingAuthority({ registered: true, status: null, commissioned: true }).level).toBe("none");
    expect(agentTradingAuthority(null).level).toBe("none");
  });

  it("only lets an active agent be commissioned", () => {
    expect(commissionProblem(active)).toBeNull();
    expect(commissionProblem({ ...active, status: "suspended" })).toMatch(/suspended/);
    expect(commissionProblem({ ...active, status: "configured" })).toMatch(/activate/);
    expect(commissionProblem(null)).toMatch(/Register/);
  });

  it("refuses an automatic live buy for a registered agent that is not commissioned", () => {
    expect(agentOrderProblem({ ...order, agent: active })).toMatch(/zero trading authority/);
    expect(agentOrderProblem({ ...order, agent: { registered: true, status: "suspended", commissioned: false } })).toMatch(/zero trading authority/);
  });

  it("allows it once the owner has commissioned the agent", () => {
    expect(agentOrderProblem({ ...order, agent: { ...active, commissioned: true } })).toBeNull();
  });

  it("refuses when the agent record could not be read", () => {
    expect(agentOrderProblem({ ...order, agent: "unreadable" })).toMatch(/could not be read/);
  });

  it("leaves hand-approved orders, paper orders, sells and TEMPs with no agent alone", () => {
    expect(agentOrderProblem({ ...order, decidedBy: "holder", agent: active })).toBeNull();
    expect(agentOrderProblem({ ...order, environment: "paper", agent: active })).toBeNull();
    expect(agentOrderProblem({ ...order, side: "sell", agent: active })).toBeNull();
    expect(agentOrderProblem({ ...order, agent: null })).toBeNull();
    expect(agentOrderProblem({ ...order, tempId: null, agent: active })).toBeNull();
  });
});
