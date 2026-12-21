import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import { AgentWindow } from "@/components/AgentWindow";
import { ACTIVATION_LABEL, AGENT_AUTHORITY_RULE, agentStates, agentTradingAuthority, commissionProblem } from "@/domain/agent-registry";
import { padTokenId } from "@/domain/token";
import { readMyAgentCommissions, setMyAgentCommission } from "@/lib/agent-registry.functions";
import { cn } from "@/lib/utils";

/**
 * Where the owner commissions a registered agent to trade. It sits inside
 * Agent Authorization on Trading Configuration and saves each switch at once.
 */
export function AgentCommissionList() {
  const qc = useQueryClient();
  const readFn = useServerFn(readMyAgentCommissions);
  const setFn = useServerFn(setMyAgentCommission);
  const list = useQuery({ queryKey: ["agent-commissions"], queryFn: () => readFn() });
  const change = useMutation({
    mutationFn: (input: { tokenId: number; commissioned: boolean }) => setFn({ data: input }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["agent-commissions"] });
      void qc.invalidateQueries({ queryKey: ["agents"] });
    },
  });
  const agents = list.data?.agents ?? [];

  return (
    <section className="mt-4 border-t-2 border-line-soft pt-4" aria-labelledby="agent-commissions">
      <h3 id="agent-commissions" className="stencil text-xs">Registered agents</h3>
      <p className="mt-1 text-sm text-ink-muted">
        {AGENT_AUTHORITY_RULE} A commissioned agent may place orders for its TEMP without your click while Automatic is on,
        inside your caps, the Risk Supervisor and the 15-Step Safety Gate. Each switch saves at once. Suspending an agent
        removes its commission.
      </p>
      {list.isLoading ? (
        <p className="mt-3 font-mono text-xs text-ink-muted">Reading your registered agents.</p>
      ) : list.error ? (
        <div role="alert" className="mt-3">
          <p className="text-sm text-tie">Your registered agents could not be read, so none can be commissioned here.</p>
          <button type="button" className="stencil mt-2 min-h-11 border-2 border-line px-3 text-[11px]" onClick={() => void list.refetch()}>Try again</button>
        </div>
      ) : agents.length === 0 ? (
        <p className="mt-3 text-sm">
          You have no registered agent, so there is none to commission.{" "}
          <Link to="/agent-registration" className="underline">Agent Registration</Link>
        </p>
      ) : (
        <AgentWindow ids={agents.map((a) => a.tokenId)} label="Registered agents" className="mt-3">
          <ul className="space-y-2">
            {agents.map((a) => {
              const facts = { registered: true, status: a.status, commissioned: a.commissioned };
              const blocked = commissionProblem(facts);
              const authority = agentTradingAuthority(facts);
              const activation = agentStates({ binding: { mine: true }, session: a.status ? { status: a.status } : null }).activation;
              const pending = change.isPending && change.variables?.tokenId === a.tokenId;
              return (
                <li key={a.tokenId} data-agent-id={a.tokenId} tabIndex={-1} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-2 border-line bg-paper p-2">
                  <div className="min-w-0">
                    <div className="truncate font-mono text-xs">TEMP {padTokenId(a.tokenId)} · agent {a.agentId}{a.name ? ` · ${a.name}` : ""}</div>
                    <div className="stencil mt-1 text-[10px] text-ink-muted">{ACTIVATION_LABEL[activation]} · {authority.label}</div>
                    {!a.commissioned && blocked && <div className="mt-1 text-xs text-ink-muted">{blocked}</div>}
                  </div>
                  <button
                    type="button"
                    aria-pressed={a.commissioned}
                    aria-label={`Trading commission for TEMP ${padTokenId(a.tokenId)}`}
                    disabled={pending || (!a.commissioned && blocked !== null)}
                    className={cn("min-h-11 min-w-16 shrink-0 rounded-full border-2 px-3 disabled:cursor-not-allowed disabled:opacity-50", a.commissioned ? "border-lime bg-lime/30" : "border-line")}
                    onClick={() => change.mutate({ tokenId: a.tokenId, commissioned: !a.commissioned })}
                  >
                    {pending ? "Saving" : a.commissioned ? "On" : "Off"}
                  </button>
                </li>
              );
            })}
          </ul>
        </AgentWindow>
      )}
      {change.error && <p role="alert" className="mt-2 text-sm text-tie">{change.error instanceof Error ? change.error.message : "The commission could not be saved. Nothing was changed."}</p>}
    </section>
  );
}
