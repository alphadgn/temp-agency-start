import { decodeEventLog, encodeFunctionData, parseAbi } from "viem";

import { TEMP_CHAIN_ID, TEMP_CONTRACT, TEMP_TOTAL_SUPPLY } from "@/domain/chain";

/**
 * Agent Registration: a holder registers an ERC-8004 agent identity for a TEMP
 * they own. Pure rules only. The registry does not know about TEMPs, so the
 * link is proven by the registration itself: the agent card address the holder
 * registers names the TEMP, the event names the wallet, and the collection is
 * read for who owns that TEMP now. Registering never grants trading authority.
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

/** The transaction the holder's wallet is asked to send. No value is attached: the registry charges no fee. */
export function registerTransaction(tokenId: number, from: string) {
  return {
    from,
    to: IDENTITY_REGISTRY,
    data: encodeFunctionData({ abi: REGISTRY_ABI, functionName: "register", args: [agentCardUri(tokenId)] }),
  };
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
  | { readonly ok: true; readonly agentId: bigint; readonly owner: string }
  | { readonly ok: false; readonly reason: string };

/**
 * Is this confirmed transaction a registration of this TEMP's agent card by
 * one of the holder's own wallets? Every answer other than yes is a refusal.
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
  let sawRegistration = false;
  let sawOtherWallet = false;
  for (const log of input.receipt.logs) {
    if (log.address.toLowerCase() !== IDENTITY_REGISTRY.toLowerCase()) continue;
    let decoded;
    try {
      decoded = decodeEventLog({
        abi: REGISTRY_ABI,
        eventName: "Registered",
        data: log.data as `0x${string}`,
        topics: log.topics as [`0x${string}`, ...`0x${string}`[]],
      });
    } catch {
      continue;
    }
    sawRegistration = true;
    if (decoded.args.agentURI !== wanted) continue;
    const owner = decoded.args.owner.toLowerCase();
    if (!wallets.has(owner)) {
      sawOtherWallet = true;
      continue;
    }
    return { ok: true, agentId: decoded.args.agentId, owner };
  }
  if (sawOtherWallet)
    return { ok: false, reason: "That registration was made by a wallet that is not signed in on this account." };
  if (sawRegistration)
    return { ok: false, reason: `That transaction registered a different agent card, not the one for TEMP #${input.tokenId}.` };
  return { ok: false, reason: "That transaction did not register an agent on the identity registry." };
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

/** What an agent may be allowed to read or send. None of these can place, approve or cancel a trade. */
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
