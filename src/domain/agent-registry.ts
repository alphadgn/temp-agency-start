import { decodeEventLog, encodeFunctionData, parseAbi } from "viem";

import { TEMP_CHAIN_ID, TEMP_CONTRACT, TEMP_TOTAL_SUPPLY } from "@/domain/chain";

/**
 * Agent Registration: a holder registers an agent identity for a TEMP they own.
 * Pure rules only. The transaction goes to the ERC-8217 adapter, which mints
 * the ERC-8004 identity and binds it to the TEMP on the chain, so public agent
 * directories that read the adapter list it. The adapter is the transaction
 * target; the identity registry is where the agent number lives. They are two
 * different contracts and are never used interchangeably here.
 * Earlier registrations went straight to the identity registry ("identity"):
 * they stay valid in this app but no directory lists them until the holder
 * registers through the adapter. Registering never grants trading authority:
 * an agent has zero trading authority unless the owner commissions it in
 * Trading Configuration (`agentTradingAuthority`, enforced by `agentOrderProblem`).
 */

/** Read from Robinhood Chain on 2026-12-20: ERC-8004 Identity Registry v2.0.0. */
export const IDENTITY_REGISTRY = "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432" as const;
/** The site the public agent card is served from. Fixed, so a card registered from a preview still resolves. */
export const AGENT_CARD_ORIGIN = "https://tempagency.wtf";

export const REGISTRY_ABI = parseAbi([
  "function register(string agentURI) returns (uint256 agentId)",
  "function ownerOf(uint256 agentId) view returns (address)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);

/**
 * The ERC-8217 adapter on Robinhood Chain. Read from the chain on 2026-12-21:
 * its identityRegistry() is IDENTITY_REGISTRY, and the function and event below
 * match real registrations sent to it (see the test fixtures).
 */
export const AGENT_ADAPTER = "0x000000009d62675362a58911e3f32FEcf46F5E18" as const;
/** The adapter's code for an ERC-721 token. */
export const ADAPTER_STANDARD_ERC721 = 0;
export const ADAPTER_ABI = parseAbi([
  "function register(uint8 standard, address nft, uint256 tokenId, string agentURI) returns (uint256 agentId)",
  "function bindingOf(uint256 agentId) view returns (uint8 standard, address nft, uint256 tokenId)",
  "event AgentBound(uint256 indexed agentId, uint8 indexed standard, address indexed nft, uint256 tokenId, address registrant)",
]);

/** How a registration reached the chain. Only "adapter" is read by public agent directories. */
export type RegistrationVia = "identity" | "adapter";
/** A public directory that lists agents registered through the adapter. */
export const AGENT_DIRECTORY_URL = "https://agentnfts.io/me";

export function validTokenId(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= TEMP_TOTAL_SUPPLY;
}

/** The public agent card for one TEMP. This exact text is what the holder registers. */
export function agentCardUri(tokenId: number): string {
  return `${AGENT_CARD_ORIGIN}/api/public/agents/${tokenId}/card`;
}

export function validTxHash(value: string): boolean {
  return /^0x[0-9a-fA-F]{64}$/.test(value.trim());
}

/**
 * The one description of the registration call. The wallet transaction and the
 * manual instructions are both built from it, so they can never name different
 * contracts or arguments.
 */
export function registrationCall(tokenId: number) {
  const uri = agentCardUri(tokenId);
  return {
    target: AGENT_ADAPTER,
    targetLabel: "ERC-8217 agent adapter",
    signature: "register(uint8 standard, address nft, uint256 tokenId, string agentURI)",
    args: [
      { name: "standard", value: String(ADAPTER_STANDARD_ERC721), note: "ERC-721" },
      { name: "nft", value: TEMP_CONTRACT, note: "the Temp Agency collection" },
      { name: "tokenId", value: String(tokenId), note: "this TEMP" },
      { name: "agentURI", value: uri, note: "this TEMP's public agent card" },
    ],
    data: encodeFunctionData({
      abi: ADAPTER_ABI,
      functionName: "register",
      args: [ADAPTER_STANDARD_ERC721, TEMP_CONTRACT, BigInt(tokenId), uri],
    }),
  } as const;
}

/** The transaction the holder's wallet is asked to send. No value is attached: neither contract charges a fee. */
export function registerTransaction(tokenId: number, from: string) {
  const call = registrationCall(tokenId);
  return { from, to: call.target, data: call.data };
}

export interface ReceiptLike {
  readonly status: "success" | "reverted";
  readonly logs: readonly {
    readonly address: string;
    readonly topics: readonly string[];
    readonly data: string;
  }[];
}

export type RegistrationCheck =
  | { readonly ok: true; readonly agentId: bigint; readonly owner: string; readonly via: RegistrationVia }
  | { readonly ok: false; readonly reason: string };

type RegisteredLog = { readonly agentId: bigint; readonly agentURI: string; readonly owner: string };

function registeredLogs(receipt: ReceiptLike): RegisteredLog[] {
  const found: RegisteredLog[] = [];
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== IDENTITY_REGISTRY.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({
        abi: REGISTRY_ABI,
        eventName: "Registered",
        data: log.data as `0x${string}`,
        topics: log.topics as [`0x${string}`, ...`0x${string}`[]],
      });
      found.push({ agentId: decoded.args.agentId, agentURI: decoded.args.agentURI, owner: decoded.args.owner.toLowerCase() });
    } catch {
      // not a Registered event
    }
  }
  return found;
}

type BoundLog = { readonly agentId: bigint; readonly standard: number; readonly nft: string; readonly tokenId: bigint; readonly registrant: string };

function boundLogs(receipt: ReceiptLike): BoundLog[] {
  const found: BoundLog[] = [];
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== AGENT_ADAPTER.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({
        abi: ADAPTER_ABI,
        eventName: "AgentBound",
        data: log.data as `0x${string}`,
        topics: log.topics as [`0x${string}`, ...`0x${string}`[]],
      });
      found.push({
        agentId: decoded.args.agentId,
        standard: decoded.args.standard,
        nft: decoded.args.nft.toLowerCase(),
        tokenId: decoded.args.tokenId,
        registrant: decoded.args.registrant.toLowerCase(),
      });
    } catch {
      // not an AgentBound event
    }
  }
  return found;
}

/**
 * Is this confirmed transaction a registration of this TEMP's agent card by
 * one of the holder's own wallets? Every answer other than yes is a refusal.
 * A registration through the adapter must bind this exact TEMP, be sent by the
 * holder, and mint an identity held by the adapter with this TEMP's card. A
 * transaction sent straight to the identity registry is still recognised, as
 * "identity", so a holder who paid for one is never refused.
 */
export function checkRegistration(input: {
  readonly receipt: ReceiptLike;
  readonly tokenId: number;
  readonly wallets: readonly string[];
}): RegistrationCheck {
  if (!validTokenId(input.tokenId)) return { ok: false, reason: "That TEMP number does not exist." };
  if (input.receipt.status !== "success")
    return { ok: false, reason: "That transaction failed on the chain, so no agent was registered." };
  const wallets = new Set(input.wallets.map((w) => w.toLowerCase()));
  const wanted = agentCardUri(input.tokenId);
  const registered = registeredLogs(input.receipt);
  const adapter = AGENT_ADAPTER.toLowerCase();

  const bound = boundLogs(input.receipt);
  if (bound.length > 0) {
    const forTemp = bound.filter(
      (b) => b.standard === ADAPTER_STANDARD_ERC721 && b.nft === TEMP_CONTRACT.toLowerCase() && b.tokenId === BigInt(input.tokenId),
    );
    if (forTemp.length === 0)
      return { ok: false, reason: `That transaction registered a different token, not TEMP #${input.tokenId}.` };
    const mine = forTemp.filter((b) => wallets.has(b.registrant));
    if (mine.length === 0)
      return { ok: false, reason: "That registration was made by a wallet that is not signed in on this account." };
    for (const b of mine) {
      const identity = registered.find((r) => r.agentId === b.agentId && r.owner === adapter);
      if (!identity) continue;
      if (identity.agentURI !== wanted) continue;
      return { ok: true, agentId: b.agentId, owner: b.registrant, via: "adapter" };
    }
    return { ok: false, reason: `That transaction registered a different agent card, not the one for TEMP #${input.tokenId}.` };
  }

  let sawOtherWallet = false;
  for (const r of registered) {
    if (r.agentURI !== wanted) continue;
    if (!wallets.has(r.owner)) {
      sawOtherWallet = true;
      continue;
    }
    return { ok: true, agentId: r.agentId, owner: r.owner, via: "identity" };
  }
  if (sawOtherWallet)
    return { ok: false, reason: "That registration was made by a wallet that is not signed in on this account." };
  if (registered.length > 0)
    return { ok: false, reason: `That transaction registered a different agent card, not the one for TEMP #${input.tokenId}.` };
  return { ok: false, reason: "That transaction did not register an agent on Robinhood Chain." };
}

/**
 * The live reads that must agree before an adapter registration is recorded:
 * the identity is held by the adapter, and the adapter says it is bound to
 * this exact TEMP.
 */
export function adapterBindingProblem(input: {
  readonly tokenId: number;
  readonly identityOwner: string;
  readonly binding: { readonly standard: number; readonly nft: string; readonly tokenId: bigint };
}): string | null {
  if (input.identityOwner.toLowerCase() !== AGENT_ADAPTER.toLowerCase())
    return "That agent identity is no longer held by the agent adapter, so it is not bound to this TEMP.";
  const b = input.binding;
  if (b.standard !== ADAPTER_STANDARD_ERC721 || b.nft.toLowerCase() !== TEMP_CONTRACT.toLowerCase() || b.tokenId !== BigInt(input.tokenId))
    return `The agent adapter does not show that agent bound to TEMP #${input.tokenId}.`;
  return null;
}

/** Whether public agent directories can see this registration, and what to say about it. */
export function directoryListing(via: RegistrationVia): { readonly listed: boolean; readonly label: string; readonly detail: string } {
  return via === "adapter"
    ? {
        listed: true,
        label: "Registered through the agent adapter",
        detail: "The agent is bound to this TEMP on the chain. Public agent directories read the adapter; this app cannot confirm when a directory shows it.",
      }
    : {
        listed: false,
        label: "Not listed in agent directories",
        detail: "This agent was registered straight on the identity registry, which is not bound to the TEMP on the chain. Public agent directories such as agentnfts.io only list agents registered through the agent adapter.",
      };
}

/** Who may manage the agent for a TEMP right now. An owner that could not be read is never treated as the holder. */
export function agentAccess(currentOwner: string | null, wallets: readonly string[]): "owner" | "not_owner" | "unknown" {
  if (!currentOwner) return "unknown";
  return wallets.some((w) => w.toLowerCase() === currentOwner.toLowerCase()) ? "owner" : "not_owner";
}

export const AGENT_ROLES = [
  { key: "research_analyst", label: "Research Analyst" },
  { key: "market_monitor", label: "Market Monitor" },
  { key: "copilot", label: "Copilot" },
] as const;
export type AgentRole = (typeof AGENT_ROLES)[number]["key"];

/** What an agent may be allowed to read or send. None of these can place, approve or cancel a trade: trading authority is only the owner's commission. */
export const AGENT_PERMISSIONS = [
  { key: "market_reviews", label: "Read Think Tank market reviews" },
  { key: "signal_data", label: "Read NFA trade signal data" },
  { key: "work_record", label: "Read this TEMP's employment record" },
  { key: "alerts", label: "Send me alerts in the app" },
] as const;
export type AgentPermission = (typeof AGENT_PERMISSIONS)[number]["key"];

export const AGENT_MODELS = [
  { key: "agency_default", label: "Agency default (kept on the latest GPT model)" },
  { key: "openai/gpt-6-astra", label: "GPT 6 Astra" },
] as const;
export type AgentModel = (typeof AGENT_MODELS)[number]["key"];

export const AGENT_NAME_MAX = 40;
export const AGENT_PERSONALITY_MAX = 600;

export interface AgentConfig {
  readonly name: string;
  readonly role: AgentRole;
  readonly personality: string;
  readonly model: AgentModel;
  readonly permissions: Readonly<Record<AgentPermission, boolean>>;
}

export function defaultAgentConfig(tokenId: number): AgentConfig {
  return {
    name: `TEMP #${tokenId}`,
    role: "research_analyst",
    personality: "",
    model: "agency_default",
    permissions: { market_reviews: true, signal_data: true, work_record: true, alerts: false },
  };
}

/** Keeps only known fields and values. An unknown permission, such as a trading one, is dropped, never stored. */
export function normalizeAgentConfig(
  tokenId: number,
  raw: unknown,
): { ok: true; config: AgentConfig } | { ok: false; reason: string } {
  const base = defaultAgentConfig(tokenId);
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const name = typeof input["name"] === "string" ? input["name"].trim() : "";
  if (!name) return { ok: false, reason: "Give the agent a name." };
  if (name.length > AGENT_NAME_MAX) return { ok: false, reason: `The name can be at most ${AGENT_NAME_MAX} characters.` };
  const role = AGENT_ROLES.find((r) => r.key === input["role"])?.key;
  if (!role) return { ok: false, reason: "Choose a role from the list." };
  const model = AGENT_MODELS.find((m) => m.key === input["model"])?.key;
  if (!model) return { ok: false, reason: "Choose a model from the list." };
  const personality = typeof input["personality"] === "string" ? input["personality"].trim() : "";
  if (personality.length > AGENT_PERSONALITY_MAX)
    return { ok: false, reason: `The personality note can be at most ${AGENT_PERSONALITY_MAX} characters.` };
  const given = (input["permissions"] && typeof input["permissions"] === "object" ? input["permissions"] : {}) as Record<string, unknown>;
  const permissions = { ...base.permissions };
  for (const p of AGENT_PERMISSIONS) permissions[p.key] = given[p.key] === true;
  return { ok: true, config: { name, role, personality, model, permissions } };
}

export type RegistrationState = "unregistered" | "registered" | "previous_holder";
export type ActivationState = "not_set_up" | "set_up" | "active" | "suspended";

/** Registration and activation are two separate facts and are always shown separately. */
export function agentStates(input: {
  readonly binding: { readonly mine: boolean } | null;
  readonly session: { readonly status: string } | null;
}): { registration: RegistrationState; activation: ActivationState } {
  const registration: RegistrationState = !input.binding ? "unregistered" : input.binding.mine ? "registered" : "previous_holder";
  const status = registration === "registered" ? input.session?.status : undefined;
  const activation: ActivationState =
    status === "active" ? "active" : status === "suspended" ? "suspended" : status === "configured" ? "set_up" : "not_set_up";
  return { registration, activation };
}

export const REGISTRATION_LABEL: Record<RegistrationState, string> = {
  unregistered: "Not registered",
  registered: "Registered",
  previous_holder: "Registered by a previous holder",
};
export const ACTIVATION_LABEL: Record<ActivationState, string> = {
  not_set_up: "Not set up",
  set_up: "Set up, not active",
  active: "Active",
  suspended: "Suspended",
};

/** The public agent card. Public facts only: nothing a holder typed and nothing about a holder. */
export function agentCard(tokenId: number, agentId: number | null, image: string | null) {
  return {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: `TEMP #${tokenId}`,
    description: `Agent identity for TEMP #${tokenId} of the Temp Agency collection on Robinhood Chain. The agent is controlled by whoever holds that TEMP.`,
    ...(image ? { image } : {}),
    services: [{ name: "web", endpoint: `${AGENT_CARD_ORIGIN}/` }],
    active: agentId !== null,
    registrations:
      agentId === null ? [] : [{ agentId, agentRegistry: `eip155:${TEMP_CHAIN_ID}:${IDENTITY_REGISTRY}` }],
    sourceToken: `eip155:${TEMP_CHAIN_ID}/erc721:${TEMP_CONTRACT}/${tokenId}`,
    supportedTrust: [],
  };
}

/**
 * Asks each reader in turn, for a few rounds, and returns the first answer.
 * Null only when every reader failed every round: one provider's hiccup is
 * never reported as an unreadable chain.
 */
export async function firstReadable<T>(
  readers: readonly (() => Promise<T>)[],
  rounds: number,
  pause: (round: number) => Promise<void>,
): Promise<T | null> {
  for (let round = 0; round < rounds; round++) {
    for (const read of readers) {
      try {
        return await read();
      } catch {
        // next reader
      }
    }
    if (round < rounds - 1) await pause(round + 1);
  }
  return null;
}

/** What the server knows about one TEMP's registered agent when authority is asked. */
export interface AgentCommissionFacts {
  /** A current registration made by this holder. */
  readonly registered: boolean;
  readonly status: string | null;
  /** The owner switched this agent's trading commission on in Trading Configuration. */
  readonly commissioned: boolean;
}

export interface AgentAuthority {
  readonly level: "none" | "commissioned";
  readonly label: string;
  readonly detail: string;
}

export const AGENT_AUTHORITY_RULE =
  "An agent has zero trading authority unless you commission it in Trading Configuration.";

/** Why an agent cannot be commissioned right now, or null when it can. Only an active agent can hold a commission. */
export function commissionProblem(agent: AgentCommissionFacts | null): string | null {
  if (!agent || !agent.registered) return "Register this TEMP's agent first.";
  if (agent.status === "suspended") return "This agent is suspended. Reactivate it on Agent Registration first.";
  if (agent.status !== "active") return "Set up and activate this agent on Agent Registration first.";
  return null;
}

/**
 * The one answer to "may this agent trade". Zero by default: only an active
 * agent registered by this holder, with the owner's commission on, has any.
 */
export function agentTradingAuthority(agent: AgentCommissionFacts | null): AgentAuthority {
  const none = (detail: string): AgentAuthority => ({ level: "none", label: "Zero trading authority", detail });
  if (!agent || !agent.registered) return none("No agent is registered for this TEMP.");
  if (agent.status === "suspended") return none("The agent is suspended, so any commission was removed.");
  if (agent.status !== "active") return none("The agent is not active yet.");
  if (!agent.commissioned) return none("You have not commissioned this agent in Trading Configuration.");
  return {
    level: "commissioned",
    label: "Commissioned by you",
    detail:
      "May place orders for this TEMP without your click while Automatic is on, inside your caps, the Risk Supervisor and the 15-Step Safety Gate.",
  };
}

/**
 * The execution-time check. A live buy that no person clicked, for a TEMP whose
 * agent this holder registered, is refused unless that agent is commissioned.
 * A record that could not be read is unknown, never permission. Paper orders,
 * orders the holder approved by hand, TEMPs with no registered agent, and
 * closing or protective sells are not touched.
 */
export function agentOrderProblem(input: {
  readonly environment: "paper" | "live";
  readonly side: "buy" | "sell";
  readonly decidedBy: "auto" | "holder";
  readonly tempId: number | null;
  readonly agent: AgentCommissionFacts | null | "unreadable";
}): string | null {
  if (input.environment !== "live" || input.side !== "buy" || input.decidedBy !== "auto" || input.tempId === null) return null;
  if (input.agent === "unreadable")
    return `The agent record for TEMP #${input.tempId} could not be read, so its trading authority is unknown. No order was sent.`;
  if (!input.agent || !input.agent.registered) return null;
  const authority = agentTradingAuthority(input.agent);
  if (authority.level === "commissioned") return null;
  return `TEMP #${input.tempId}'s registered agent has zero trading authority: ${authority.detail} No order was sent.`;
}
