import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  confirmRegistration,
  readAgentAudit,
  readAgentCommissions,
  readAgents,
  saveAgentConfig,
  setAgentActive,
  setAgentCommission,
  type AgentAuditRow,
  type AgentCommissionRow,
  type AgentRow,
  type ConfirmResult,
} from "@/lib/agent-registry.server";

const tokenId = z.number().int().min(1).max(2222);

export const readMyAgents = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ tokenIds: z.array(tokenId).max(2222) }).parse(d))
  .handler(async ({ context, data }): Promise<{ agents: AgentRow[]; audit: AgentAuditRow[] }> => {
    const [agents, audit] = await Promise.all([readAgents(context.userId, data.tokenIds), readAgentAudit(context.userId)]);
    return { agents, audit };
  });

export const confirmAgentRegistration = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ tokenId, txHash: z.string().max(80) }).parse(d))
  .handler(async ({ context, data }): Promise<ConfirmResult> => confirmRegistration(context.userId, data.tokenId, data.txHash));

export const saveMyAgentConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ tokenId, config: z.record(z.string(), z.unknown()) }).parse(d))
  .handler(async ({ context, data }): Promise<{ ok: true }> => {
    await saveAgentConfig(context.userId, data.tokenId, data.config);
    return { ok: true };
  });

export const setMyAgentActive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ tokenId, active: z.boolean() }).parse(d))
  .handler(async ({ context, data }): Promise<{ ok: true }> => {
    await setAgentActive(context.userId, data.tokenId, data.active);
    return { ok: true };
  });

export const readMyAgentCommissions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ agents: AgentCommissionRow[] }> => ({ agents: await readAgentCommissions(context.userId) }));

export const setMyAgentCommission = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ tokenId, commissioned: z.boolean() }).parse(d))
  .handler(async ({ context, data }): Promise<{ ok: true }> => {
    await setAgentCommission(context.userId, data.tokenId, data.commissioned);
    return { ok: true };
  });
