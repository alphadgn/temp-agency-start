import { describe, expect, it } from "vitest";
import { encodeAbiParameters, encodeEventTopics } from "viem";

import {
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
  normalizeAgentConfig,
  validTokenId,
  type ReceiptLike,
} from "@/domain/agent-registry";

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
    expect(r).toEqual({ ok: true, agentId: 28432n, owner: HOLDER });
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
