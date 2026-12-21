import type { Address } from "viem";

import {
  ADAPTER_ABI,
  adapterBindingProblem,
  AGENT_ADAPTER,
  agentAccess,
  agentCardUri,
  commissionProblem,
  checkRegistration,
  IDENTITY_REGISTRY,
  normalizeAgentConfig,
  REGISTRY_ABI,
  validTokenId,
  validTxHash,
  type AgentCommissionFacts,
  type AgentConfig,
  type RegistrationVia,
} from "@/domain/agent-registry";

/**
 * Server side of Agent Registration. Every write re-reads who owns the TEMP on
 * the collection contract first; an owner that cannot be read refuses. Bindings
 * are written only by `bind_agent_via`, which also turns a holder's own earlier
 * identity-only registration into an adapter one in place, so the setup and the
 * commission attached to that binding are never stranded. Nothing
 * here sends a transaction, holds a key or places an order. The only trading
 * fact it owns is the owner's commission: off by default, on only for an active
 * agent, and removed by the database the moment the agent stops being active.
 */

export interface AgentRow {
  readonly tokenId: number;
  readonly binding: {
    readonly agentId: number;
    readonly mine: boolean;
    readonly txHash: string | null;
    readonly registeredAt: string;
    /** "adapter" is bound to the TEMP on the chain and read by agent directories; "identity" is not. */
    readonly via: RegistrationVia;
  } | null;
  readonly session: {
    readonly status: string;
    readonly suspendedReason: string | null;
    readonly commissioned: boolean;
    readonly commissionedAt: string | null;
    readonly config: AgentConfig;
  } | null;
}

export interface AgentAuditRow {
  readonly tokenId: number;
  readonly event: string;
  readonly at: string;
}

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

async function walletsOf(userId: string): Promise<string[]> {
  const db = await admin();
  const { data, error } = await db.from("wallet_links").select("address").eq("user_id", userId);
  if (error) throw new Error("Your linked wallets could not be read.");
  return (data ?? []).map((w) => w.address.toLowerCase());
}

async function liveOwner(tokenId: number): Promise<string | null> {
  const { ownerOfTemp } = await import("@/lib/chain.server");
  return ownerOfTemp(tokenId);
}

/** The ownership gate for every agent management action. */
async function requireHolder(userId: string, tokenId: number): Promise<{ owner: string; wallets: string[] }> {
  if (!validTokenId(tokenId)) throw new Error("That TEMP number does not exist.");
  const wallets = await walletsOf(userId);
  const owner = await liveOwner(tokenId);
  const access = agentAccess(owner, wallets);
  if (access === "unknown")
    throw new Error("Robinhood Chain could not be read to confirm who owns this TEMP, so nothing was changed. Try again shortly.");
  if (access === "not_owner") throw new Error(`None of your signed-in wallets holds TEMP #${tokenId} right now.`);
  return { owner: owner as string, wallets };
}

function configOf(row: {
  agent_name: string;
  agent_role: string;
  personality: string;
  model_id: string;
  permissions: unknown;
  token_id: number;
}): AgentConfig | null {
  const parsed = normalizeAgentConfig(row.token_id, {
    name: row.agent_name,
    role: row.agent_role,
    personality: row.personality,
    model: row.model_id,
    permissions: row.permissions,
  });
  return parsed.ok ? parsed.config : null;
}

/**
 * A holder's agents for the TEMPs listed, plus a sweep of their own bindings:
 * an agent whose TEMP has left the holder's wallets is suspended on the spot.
 */
export async function readAgents(userId: string, tokenIds: readonly number[]): Promise<AgentRow[]> {
  const db = await admin();
  const ids = [...new Set(tokenIds.filter(validTokenId))];
  const [{ data: mine, error: mineError }, { data: sessions, error: sessionError }] = await Promise.all([
    db.from("nft_agent_bindings").select("id,token_id").eq("user_id", userId).is("superseded_at", null),
    db
      .from("agent_holder_sessions")
      .select("binding_id,token_id,status,suspended_reason,trading_commissioned,commissioned_at,agent_name,agent_role,personality,model_id,permissions")
      .eq("user_id", userId),
  ]);
  if (mineError || sessionError) throw new Error("Your agents could not be read.");

  // Transfer sweep: only tokens with a session that is not already suspended need a chain read.
  const live = (sessions ?? []).filter((s) => s.status !== "suspended" && (mine ?? []).some((b) => b.id === s.binding_id));
  if (live.length > 0) {
    const wallets = await walletsOf(userId);
    const { ownersOf } = await import("@/lib/chain.server");
    const owners = await ownersOf(live.map((s) => s.token_id));
    for (const s of live) {
      if (agentAccess(owners.get(s.token_id) ?? null, wallets) !== "not_owner") continue;
      const { error } = await db
        .from("agent_holder_sessions")
        .update({ status: "suspended", suspended_reason: "ownership_changed", suspended_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("binding_id", s.binding_id)
        .neq("status", "suspended");
      if (error) throw new Error("An agent could not be suspended after its TEMP moved.");
      await db.from("agent_audit_log").insert({ token_id: s.token_id, user_id: userId, event: "suspended", detail: { reason: "ownership_changed" } });
      s.status = "suspended";
      s.suspended_reason = "ownership_changed";
      s.trading_commissioned = false;
      s.commissioned_at = null;
    }
  }

  if (ids.length === 0) return [];
  const { data: bindings, error } = await db
    .from("nft_agent_bindings")
    .select("id,token_id,agent_id,user_id,tx_hash,registered_at,registered_via")
    .in("token_id", ids)
    .is("superseded_at", null);
  if (error) throw new Error("Agent registrations could not be read.");

  return ids.map((tokenId) => {
    const b = (bindings ?? []).find((row) => row.token_id === tokenId) ?? null;
    const isMine = b?.user_id === userId;
    const s = isMine ? (sessions ?? []).find((row) => row.binding_id === b?.id) ?? null : null;
    const config = s ? configOf(s) : null;
    return {
      tokenId,
      binding: b
        ? {
            agentId: Number(b.agent_id),
            mine: isMine,
            txHash: isMine ? b.tx_hash : null,
            registeredAt: b.registered_at,
            via: b.registered_via === "adapter" ? "adapter" : "identity",
          }
        : null,
      session: s && config
        ? { status: s.status, suspendedReason: s.suspended_reason, commissioned: s.trading_commissioned === true, commissionedAt: s.commissioned_at, config }
        : null,
    };
  });
}

export async function readAgentAudit(userId: string): Promise<AgentAuditRow[]> {
  const db = await admin();
  const { data, error } = await db
    .from("agent_audit_log")
    .select("token_id,event,created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error("Your agent history could not be read.");
  return (data ?? []).map((r) => ({ tokenId: r.token_id, event: r.event, at: r.created_at }));
}

export type ConfirmResult =
  | { readonly status: "registered"; readonly agentId: number; readonly via: RegistrationVia }
  | { readonly status: "pending"; readonly message: string }
  | { readonly status: "refused"; readonly message: string };

/** Checks a registration transaction against the chain and records the binding once. */
export async function confirmRegistration(userId: string, tokenId: number, txHash: string): Promise<ConfirmResult> {
  const hash = txHash.trim().toLowerCase();
  if (!validTxHash(hash)) return { status: "refused", message: "That is not a transaction hash. It starts with 0x and has 64 more characters." };
  if (!validTokenId(tokenId)) return { status: "refused", message: "That TEMP number does not exist." };
  const wallets = await walletsOf(userId);
  const owner = await liveOwner(tokenId);
  const access = agentAccess(owner, wallets);
  // An unreadable chain is not a failed registration: the transaction stands and the check is simply asked again.
  if (access === "unknown" || owner === null)
    return { status: "pending", message: "Robinhood Chain could not be read just now. Your transaction is not lost and nothing was recorded yet. Checking again." };
  if (access === "not_owner") return { status: "refused", message: `None of your signed-in wallets holds TEMP #${tokenId} right now.` };
  const { receiptOf, resilientRead } = await import("@/lib/chain.server");

  const receipt = await receiptOf(hash as `0x${string}`);
  if (!receipt) return { status: "pending", message: "Robinhood Chain has not confirmed that transaction yet. Nothing was recorded." };
  const checked = checkRegistration({ receipt, tokenId, wallets });
  if (!checked.ok) return { status: "refused", message: checked.reason };
  if (checked.owner !== owner)
    return { status: "refused", message: `TEMP #${tokenId} is held by a different one of your wallets than the one that registered. Register from the wallet that holds it.` };

  const agentOwnerRead = await resilientRead((client) =>
    client.readContract({ address: IDENTITY_REGISTRY as Address, abi: REGISTRY_ABI, functionName: "ownerOf", args: [checked.agentId] }),
  );
  if (!agentOwnerRead)
    return { status: "pending", message: "The identity registry could not be read to confirm the agent. Nothing was recorded yet. Checking again." };
  if (checked.via === "adapter") {
    // The identity is held by the adapter; the adapter itself must say it is bound to this TEMP.
    const binding = await resilientRead((client) =>
      client.readContract({ address: AGENT_ADAPTER as Address, abi: ADAPTER_ABI, functionName: "bindingOf", args: [checked.agentId] }),
    );
    if (!binding)
      return { status: "pending", message: "The agent adapter could not be read to confirm the agent. Nothing was recorded yet. Checking again." };
    const problem = adapterBindingProblem({
      tokenId,
      identityOwner: agentOwnerRead,
      binding: { standard: binding[0], nft: binding[1], tokenId: binding[2] },
    });
    if (problem) return { status: "refused", message: problem };
  } else if (agentOwnerRead.toLowerCase() !== owner) {
    return { status: "refused", message: "That agent identity is no longer held by the wallet that holds this TEMP." };
  }

  const db = await admin();
  const { error } = await db.rpc("bind_agent_via", {
    p_user: userId,
    p_token: tokenId,
    p_agent: Number(checked.agentId),
    p_uri: agentCardUri(tokenId),
    p_address: owner,
    p_tx: hash,
    p_via: checked.via,
  });
  if (error) {
    if (error.message.includes("already_registered") || error.code === "23505")
      return {
        status: "refused",
        message:
          checked.via === "adapter"
            ? `TEMP #${tokenId} is already registered through the agent adapter, or that transaction was already used. Nothing was recorded twice.`
            : `TEMP #${tokenId} already has a registered agent, or that transaction was already used. Nothing was recorded twice.`,
      };
    throw new Error("The registration could not be recorded.");
  }
  return { status: "registered", agentId: Number(checked.agentId), via: checked.via };
}

async function myBinding(userId: string, tokenId: number) {
  const db = await admin();
  const { data, error } = await db
    .from("nft_agent_bindings")
    .select("id,user_id")
    .eq("token_id", tokenId)
    .is("superseded_at", null)
    .maybeSingle();
  if (error) throw new Error("The agent registration could not be read.");
  if (!data || data.user_id !== userId) throw new Error(`Register an agent for TEMP #${tokenId} first.`);
  return data;
}

export async function saveAgentConfig(userId: string, tokenId: number, raw: unknown): Promise<void> {
  const parsed = normalizeAgentConfig(tokenId, raw);
  if (!parsed.ok) throw new Error(parsed.reason);
  const { owner } = await requireHolder(userId, tokenId);
  const binding = await myBinding(userId, tokenId);
  const db = await admin();
  const c = parsed.config;
  const fields = {
    agent_name: c.name,
    agent_role: c.role,
    personality: c.personality,
    model_id: c.model,
    permissions: c.permissions,
    holder_address: owner,
    updated_at: new Date().toISOString(),
  };
  const { data: existing, error: readError } = await db.from("agent_holder_sessions").select("id").eq("binding_id", binding.id).maybeSingle();
  if (readError) throw new Error("The agent setup could not be read.");
  const { error } = existing
    ? await db.from("agent_holder_sessions").update(fields).eq("id", existing.id)
    : await db.from("agent_holder_sessions").insert({ ...fields, binding_id: binding.id, token_id: tokenId, user_id: userId });
  if (error) throw new Error("The agent setup could not be saved.");
  await db.from("agent_audit_log").insert({ token_id: tokenId, user_id: userId, event: "configured", actor_address: owner });
}

export async function setAgentActive(userId: string, tokenId: number, active: boolean): Promise<void> {
  const { owner } = await requireHolder(userId, tokenId);
  const binding = await myBinding(userId, tokenId);
  const db = await admin();
  const { data: session, error: readError } = await db.from("agent_holder_sessions").select("id,status").eq("binding_id", binding.id).maybeSingle();
  if (readError) throw new Error("The agent setup could not be read.");
  if (!session) throw new Error("Save the agent's setup before activating it.");
  const now = new Date().toISOString();
  const { error } = await db
    .from("agent_holder_sessions")
    .update(
      active
        ? { status: "active", activated_at: now, suspended_at: null, suspended_reason: null, holder_address: owner, updated_at: now }
        : { status: "suspended", suspended_at: now, suspended_reason: "holder", updated_at: now },
    )
    .eq("id", session.id);
  if (error) throw new Error("The agent's status could not be changed.");
  await db.from("agent_audit_log").insert({
    token_id: tokenId,
    user_id: userId,
    event: active ? (session.status === "suspended" ? "recovered" : "activated") : "suspended",
    actor_address: owner,
    detail: active ? {} : { reason: "holder" },
  });
}

/**
 * What the safety gate needs about one TEMP's agent. A registration by someone
 * else is not this holder's agent. A failed read is "unreadable", never null.
 */
export async function agentGateFacts(userId: string, tokenId: number): Promise<AgentCommissionFacts | null | "unreadable"> {
  try {
    const db = await admin();
    const { data: binding, error } = await db
      .from("nft_agent_bindings")
      .select("id,user_id")
      .eq("token_id", tokenId)
      .is("superseded_at", null)
      .maybeSingle();
    if (error) return "unreadable";
    if (!binding || binding.user_id !== userId) return null;
    const { data: session, error: sessionError } = await db
      .from("agent_holder_sessions")
      .select("status,trading_commissioned")
      .eq("binding_id", binding.id)
      .maybeSingle();
    if (sessionError) return "unreadable";
    return { registered: true, status: session?.status ?? null, commissioned: session?.trading_commissioned === true };
  } catch {
    return "unreadable";
  }
}

export interface AgentCommissionRow {
  readonly tokenId: number;
  readonly agentId: number;
  readonly name: string | null;
  readonly status: string | null;
  readonly commissioned: boolean;
  readonly commissionedAt: string | null;
}

/** Every agent this holder registered, for the commissioning list in Trading Configuration. */
export async function readAgentCommissions(userId: string): Promise<AgentCommissionRow[]> {
  const db = await admin();
  const [{ data: bindings, error }, { data: sessions, error: sessionError }] = await Promise.all([
    db.from("nft_agent_bindings").select("id,token_id,agent_id").eq("user_id", userId).is("superseded_at", null).order("token_id"),
    db.from("agent_holder_sessions").select("binding_id,agent_name,status,trading_commissioned,commissioned_at").eq("user_id", userId),
  ]);
  if (error || sessionError) throw new Error("Your registered agents could not be read.");
  return (bindings ?? []).map((b) => {
    const s = (sessions ?? []).find((row) => row.binding_id === b.id) ?? null;
    return {
      tokenId: b.token_id,
      agentId: Number(b.agent_id),
      name: s?.agent_name ?? null,
      status: s?.status ?? null,
      commissioned: s?.trading_commissioned === true,
      commissionedAt: s?.commissioned_at ?? null,
    };
  });
}

/**
 * The owner gives or removes one agent's trading commission. Giving it re-reads
 * who holds the TEMP and needs an active agent. Removing it always works, even
 * when the chain cannot be read: taking authority away never waits on a read.
 */
export async function setAgentCommission(userId: string, tokenId: number, on: boolean): Promise<void> {
  if (!validTokenId(tokenId)) throw new Error("That TEMP number does not exist.");
  const actor = on ? (await requireHolder(userId, tokenId)).owner : null;
  const binding = await myBinding(userId, tokenId);
  const db = await admin();
  const { data: session, error: readError } = await db
    .from("agent_holder_sessions")
    .select("id,status,trading_commissioned")
    .eq("binding_id", binding.id)
    .maybeSingle();
  if (readError) throw new Error("The agent setup could not be read.");
  if (on) {
    const problem = commissionProblem({ registered: true, status: session?.status ?? null, commissioned: false });
    if (problem) throw new Error(problem);
  }
  if (!session) return;
  if (session.trading_commissioned === on) return;
  const now = new Date().toISOString();
  let write = db
    .from("agent_holder_sessions")
    .update({ trading_commissioned: on, commissioned_at: on ? now : null, updated_at: now })
    .eq("id", session.id);
  // Only an agent that is still active at the moment of the write can receive it.
  if (on) write = write.eq("status", "active");
  const { data: changed, error } = await write.select("id,trading_commissioned");
  if (error) throw new Error("The commission could not be saved. Nothing was changed.");
  if (on && !(changed ?? []).some((row) => row.trading_commissioned === true))
    throw new Error("The agent stopped being active, so it was not commissioned.");
  await db.from("agent_audit_log").insert({
    token_id: tokenId,
    user_id: userId,
    event: on ? "commissioned" : "decommissioned",
    ...(actor ? { actor_address: actor } : {}),
    detail: { by: "owner", where: "trading_configuration" },
  });
}

/** The agent id shown on the public card: the current binding only, nothing about its holder. */
export async function currentAgentId(tokenId: number): Promise<number | null> {
  const db = await admin();
  const { data, error } = await db.from("nft_agent_bindings").select("agent_id").eq("token_id", tokenId).is("superseded_at", null).maybeSingle();
  if (error) throw new Error("unreadable");
  return data ? Number(data.agent_id) : null;
}
