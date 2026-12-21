import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { Link } from "@tanstack/react-router";

import { AgentWindow } from "@/components/AgentWindow";
import { TempPortrait } from "@/components/TempPortrait";
import {
  ACTIVATION_LABEL,
  AGENT_AUTHORITY_RULE,
  AGENT_DIRECTORY_URL,
  AGENT_MODELS,
  AGENT_NAME_MAX,
  AGENT_PERMISSIONS,
  AGENT_PERSONALITY_MAX,
  AGENT_ROLES,
  REGISTRATION_LABEL,
  agentStates,
  agentTradingAuthority,
  defaultAgentConfig,
  directoryListing,
  registrationCall,
  type AgentConfig,
} from "@/domain/agent-registry";
import { TEMP_CHAIN_ID, TEMP_CHAIN_NAME, TEMP_EXPLORER, shortAddress } from "@/domain/chain";
import { padTokenId } from "@/domain/token";
import { NoBrowserWallet, sendAgentRegistration } from "@/lib/agent-register-wallet";
import {
  confirmAgentRegistration,
  readMyAgents,
  saveMyAgentConfig,
  setMyAgentActive,
} from "@/lib/agent-registry.functions";
import type { AgentRow } from "@/lib/agent-registry.server";
import { useAuth } from "@/lib/auth";
import { listWallets, myTemps } from "@/lib/chain.functions";
import { cn } from "@/lib/utils";

const EVENT_LABEL: Record<string, string> = {
  registered: "Registered on Robinhood Chain",
  configured: "Setup saved",
  activated: "Activated",
  suspended: "Suspended",
  recovered: "Reactivated",
  ownership_changed: "TEMP moved to another holder",
  listed: "Registered again through the agent adapter",
  commissioned: "Commissioned to trade by you",
  decommissioned: "Trading commission removed",
};

const button = "stencil min-h-11 border-2 border-line px-3 py-2 text-[11px] disabled:cursor-not-allowed disabled:opacity-50";
const field = "w-full border-2 border-line bg-paper px-2 py-2 font-mono text-xs";

function message(e: unknown): string {
  return e instanceof Error ? e.message : "Something went wrong. Nothing was changed.";
}

export function AgentRegistrationScreen() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const walletsFn = useServerFn(listWallets);
  const holdingsFn = useServerFn(myTemps);
  const agentsFn = useServerFn(readMyAgents);
  const [selected, setSelected] = useState<number | null>(null);

  const wallets = useQuery({ queryKey: ["agent-wallets", user?.id ?? null], queryFn: () => walletsFn(), enabled: !!user });
  const held = useQuery({
    queryKey: ["agent-holdings", user?.id ?? null],
    queryFn: () => holdingsFn({ data: { refresh: false } }),
    enabled: !!user,
  });
  const ids = held.data?.tokenIds ?? [];
  const agentsKey = ["agents", user?.id ?? null, ids.join(",")];
  const agents = useQuery({
    queryKey: agentsKey,
    queryFn: () => agentsFn({ data: { tokenIds: [...ids] } }),
    enabled: !!user && held.isSuccess,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["agents", user?.id ?? null] });

  const rowOf = (id: number): AgentRow => agents.data?.agents.find((a) => a.tokenId === id) ?? { tokenId: id, binding: null, session: null };
  const current = selected !== null && ids.includes(selected) ? rowOf(selected) : null;

  return (
    <div className="space-y-5">
      <header className="panel">
        <h1 className="font-display text-2xl uppercase">Agent Registration</h1>
        <p className="mt-2 text-sm text-ink-muted">
          Register an on-chain agent identity for a TEMP you hold, set it up, then activate it. Your TEMP is never moved,
          locked or changed. Registering an agent grants no trading authority. {AGENT_AUTHORITY_RULE}
        </p>
        <p className="mt-2 font-mono text-[11px] text-ink-muted">
          {wallets.data && wallets.data.length > 0
            ? `Signed in with ${wallets.data.map((w) => shortAddress(w.address)).join(", ")} · ${TEMP_CHAIN_NAME} (${TEMP_CHAIN_ID})`
            : "Reading your signed-in wallets."}
        </p>
      </header>

      <section className="panel" aria-labelledby="agent-temps">
        <h2 id="agent-temps" className="stencil text-xs">1. Choose a TEMP</h2>
        {held.isLoading || agents.isLoading ? (
          <p className="mt-3 font-mono text-xs text-ink-muted">Reading your TEMPs from the chain.</p>
        ) : held.error || agents.error ? (
          <div role="alert" className="mt-3">
            <p className="text-sm text-tie">Your TEMPs or their agents could not be read, so none are listed.</p>
            <button type="button" className={cn(button, "mt-2")} onClick={() => { void held.refetch(); void agents.refetch(); }}>
              Try again
            </button>
          </div>
        ) : ids.length === 0 ? (
          <p className="mt-3 text-sm">None of your signed-in wallets holds a TEMP, so there is no agent to register.</p>
        ) : (
          <AgentWindow ids={ids} label="Your TEMPs" className="mt-3" onJump={setSelected}>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {ids.map((id) => {
              const s = agentStates(rowOf(id));
              return (
                <li key={id}>
                  <button
                    type="button"
                    data-agent-id={id}
                    aria-pressed={selected === id}
                    onClick={() => setSelected(id)}
                    className={cn("block w-full border-2 border-line bg-paper p-2 text-left hard-sm", selected === id && "outline outline-2 outline-lime")}
                  >
                    <TempPortrait tokenId={id} src={held.data?.images?.[id]} />
                    <div className="mt-2 font-mono text-xs">TEMP {padTokenId(id)}</div>
                    <div className="stencil mt-1 text-[10px]">{REGISTRATION_LABEL[s.registration]}</div>
                    <div className="stencil text-[10px] text-ink-muted">{ACTIVATION_LABEL[s.activation]}</div>
                  </button>
                </li>
              );
            })}
          </ul>
          </AgentWindow>
        )}
      </section>

      {current && (
        <AgentPanel
          key={current.tokenId}
          row={current}
          wallets={(wallets.data ?? []).map((w) => w.address)}
          onChanged={refresh}
        />
      )}

      {agents.data && agents.data.audit.length > 0 && (
        <section className="panel" aria-labelledby="agent-history">
          <h2 id="agent-history" className="stencil text-xs">Agent history</h2>
          <ul className="mt-3 divide-y-2 divide-line-soft font-mono text-xs">
            {agents.data.audit.map((a, i) => (
              <li key={i} className="flex flex-wrap justify-between gap-2 py-2">
                <span>TEMP {padTokenId(a.tokenId)} · {EVENT_LABEL[a.event] ?? a.event}</span>
                <span className="text-ink-muted">{a.at.slice(0, 16).replace("T", " · ")} UTC</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function AgentPanel({ row, wallets, onChanged }: { row: AgentRow; wallets: readonly string[]; onChanged: () => void }) {
  const id = row.tokenId;
  const states = agentStates(row);
  const registered = states.registration === "registered";
  return (
    <div className="space-y-5">
      <RegisterStep row={row} wallets={wallets} onChanged={onChanged} />
      {registered && <SetupStep row={row} onChanged={onChanged} />}
      {registered && (
        <ActivateStep tokenId={id} status={row.session?.status ?? null} reason={row.session?.suspendedReason ?? null} onChanged={onChanged} />
      )}
      {registered && <AuthorityStep row={row} />}
    </div>
  );
}

function RegisterStep({ row, wallets, onChanged }: { row: AgentRow; wallets: readonly string[]; onChanged: () => void }) {
  const id = row.tokenId;
  const states = agentStates(row);
  const confirmFn = useServerFn(confirmAgentRegistration);
  const [hash, setHash] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const [busy, setBusy] = useState(false);

  /** Asks the server to check the transaction; a transaction not yet confirmed is asked again for about a minute. */
  async function confirm(txHash: string, tries: number) {
    for (let i = 0; i < tries; i++) {
      let result: Awaited<ReturnType<typeof confirmFn>>;
      try {
        result = await confirmFn({ data: { tokenId: id, txHash } });
      } catch {
        // A dropped connection is asked again: the transaction is already on the chain and is never sent twice.
        result = { status: "pending", message: "The check could not be reached just now. Your transaction is not lost. Checking again." };
      }
      if (result.status === "registered") {
        setNote(
          result.via === "adapter"
            ? `Registered through the agent adapter. This TEMP's agent is number ${result.agentId}. Agent directories read the adapter; this app cannot confirm when one shows it.`
            : `Recorded. This TEMP's agent is number ${result.agentId} on the identity registry. That transaction did not go through the agent adapter, so agent directories do not list it yet.`,
        );
        setProblem(null);
        onChanged();
        return;
      }
      if (result.status === "refused") {
        setProblem(result.message);
        setNote(null);
        return;
      }
      setNote(result.message);
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 4000));
    }
    setProblem("The transaction could not be confirmed yet. Do not register again: keep the hash and press Check transaction again in a minute.");
  }

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (e) {
      if (e instanceof NoBrowserWallet) setManual(true);
      setProblem(message(e));
    } finally {
      setBusy(false);
    }
  }

  const registerInWallet = () =>
    run(async () => {
      setNote("Check your wallet: approve one transaction on Robinhood Chain.");
      const txHash = await sendAgentRegistration(id, wallets);
      setHash(txHash);
      setNote("Transaction sent. Waiting for Robinhood Chain to confirm it.");
      await confirm(txHash, 15);
    });

  const call = registrationCall(id);
  const listing = row.binding?.mine ? directoryListing(row.binding.via) : null;
  const controls = (
    <>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={cn(button, "accent-fill")} disabled={busy} onClick={() => void registerInWallet()}>
          {busy ? "Working" : "Register in my wallet"}
        </button>
        <button type="button" className={button} aria-expanded={manual} onClick={() => setManual((v) => !v)}>
          Register another way
        </button>
      </div>
      {manual && (
        <div className="mt-3 border-2 border-line-soft bg-paper p-3 text-sm">
          <p>
            If this browser has no wallet (for example Safari on an iPhone), send the transaction from the wallet that holds
            this TEMP, then paste its hash here. Send it once: the chain accepts a repeat and you would pay for it again.
          </p>
          <dl className="mt-2 space-y-1 break-all font-mono text-[11px]">
            <div><dt className="inline text-ink-muted">Network: </dt><dd className="inline">{TEMP_CHAIN_NAME} ({TEMP_CHAIN_ID})</dd></div>
            <div><dt className="inline text-ink-muted">Contract ({call.targetLabel}): </dt><dd className="inline">{call.target}</dd></div>
            <div><dt className="inline text-ink-muted">Function: </dt><dd className="inline">{call.signature}</dd></div>
            {call.args.map((arg) => (
              <div key={arg.name}>
                <dt className="inline text-ink-muted">{arg.name} ({arg.note}): </dt>
                <dd className="inline">{arg.value}</dd>
              </div>
            ))}
          </dl>
          <a className="mt-2 inline-block underline" href={`${TEMP_EXPLORER}/address/${call.target}?tab=write_proxy`} target="_blank" rel="noreferrer">
            Open the adapter on the block explorer
          </a>
          <label className="stencil mt-3 block text-[10px]" htmlFor={`agent-hash-${id}`}>Transaction hash</label>
          <input id={`agent-hash-${id}`} className={cn(field, "mt-1")} value={hash} onChange={(e) => setHash(e.target.value)} placeholder="0x" autoComplete="off" />
          <button type="button" className={cn(button, "mt-2")} disabled={busy || hash.trim() === ""} onClick={() => void run(() => confirm(hash, 1))}>
            Check transaction
          </button>
        </div>
      )}
    </>
  );

  return (
    <section className="panel" aria-labelledby="agent-register">
      <h2 id="agent-register" className="stencil text-xs">2. Register TEMP {padTokenId(id)}</h2>
      <p className="mt-2 font-mono text-xs">
        Registration: <strong>{REGISTRATION_LABEL[states.registration]}</strong>
        {row.binding ? ` · agent number ${row.binding.agentId}` : ""}
      </p>
      {states.registration === "registered" && listing ? (
        <>
          <p className="mt-2 font-mono text-xs">
            Agent directories: <strong>{listing.label}</strong>
          </p>
          <p className="mt-2 text-sm">
            {listing.detail}{" "}
            {row.binding?.txHash && (
              <a className="underline" href={`${TEMP_EXPLORER}/tx/${row.binding.txHash}`} target="_blank" rel="noreferrer">
                View the registration transaction
              </a>
            )}
          </p>
          {listing.listed ? (
            <a className={cn(button, "mt-3 inline-flex items-center")} href={AGENT_DIRECTORY_URL} target="_blank" rel="noreferrer">
              Open agentnfts.io
            </a>
          ) : (
            <div className="mt-3 border-2 border-line-soft bg-sunk p-3">
              <h3 className="stencil text-[11px]">Register through the agent adapter</h3>
              <p className="mt-2 text-sm">
                This sends one more transaction from your wallet and you pay its network fee. The agent gets a new number.
                Your setup, activation and trading commission stay exactly as they are. Agent number {row.binding?.agentId}{" "}
                stays on the identity registry, unused by this app.
              </p>
              {controls}
            </div>
          )}
        </>
      ) : states.registration === "registered" ? null : (
        <>
          {states.registration === "previous_holder" && (
            <p className="mt-2 text-sm">
              A previous holder registered an agent for this TEMP. Their setup and history stay private to them and are not
              shown here. Registering your own agent replaces theirs for this TEMP.
            </p>
          )}
          <p className="mt-2 text-sm text-ink-muted">
            Your wallet sends one transaction to the agent adapter on {TEMP_CHAIN_NAME}, which creates the agent identity and
            binds it to this TEMP so agent directories can list it. Neither contract charges a fee; you pay the network fee
            your wallet shows. Ownership of the TEMP is read from the collection contract before anything is recorded.
          </p>
          {controls}
        </>
      )}
      {note && <p role="status" className="mt-3 font-mono text-xs">{note}</p>}
      {problem && <p role="alert" className="mt-3 text-sm text-tie">{problem}</p>}
    </section>
  );
}

function SetupStep({ row, onChanged }: { row: AgentRow; onChanged: () => void }) {
  const id = row.tokenId;
  const saveFn = useServerFn(saveMyAgentConfig);
  const [config, setConfig] = useState<AgentConfig>(row.session?.config ?? defaultAgentConfig(id));
  const [saved, setSaved] = useState(false);
  useEffect(() => setSaved(false), [config]);
  const save = useMutation({
    mutationFn: () => saveFn({ data: { tokenId: id, config: { ...config } } }),
    onSuccess: () => {
      setSaved(true);
      onChanged();
    },
  });
  return (
    <section className="panel" aria-labelledby="agent-setup">
      <h2 id="agent-setup" className="stencil text-xs">3. Set up the agent</h2>
      <p className="mt-2 text-sm text-ink-muted">This setup is private to you. It is not on the chain and does not move with the TEMP.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="stencil block text-[10px]" htmlFor={`agent-name-${id}`}>Name</label>
          <input id={`agent-name-${id}`} className={cn(field, "mt-1")} maxLength={AGENT_NAME_MAX} value={config.name} onChange={(e) => setConfig({ ...config, name: e.target.value })} />
        </div>
        <div>
          <label className="stencil block text-[10px]" htmlFor={`agent-role-${id}`}>Role</label>
          <select id={`agent-role-${id}`} className={cn(field, "mt-1")} value={config.role} onChange={(e) => setConfig({ ...config, role: e.target.value as AgentConfig["role"] })}>
            {AGENT_ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="stencil block text-[10px]" htmlFor={`agent-personality-${id}`}>Personality</label>
          <textarea id={`agent-personality-${id}`} className={cn(field, "mt-1 min-h-24")} maxLength={AGENT_PERSONALITY_MAX} value={config.personality} onChange={(e) => setConfig({ ...config, personality: e.target.value })} />
        </div>
        <div className="sm:col-span-2">
          <label className="stencil block text-[10px]" htmlFor={`agent-model-${id}`}>Model</label>
          <select id={`agent-model-${id}`} className={cn(field, "mt-1")} value={config.model} onChange={(e) => setConfig({ ...config, model: e.target.value as AgentConfig["model"] })}>
            {AGENT_MODELS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select>
        </div>
      </div>
      <fieldset className="mt-4">
        <legend className="stencil text-[10px]">Permissions</legend>
        <p className="mt-1 text-xs text-ink-muted">
          None of these lets the agent place, approve, modify or cancel a trade. {AGENT_AUTHORITY_RULE}
        </p>
        <ul className="mt-2 space-y-2">
          {AGENT_PERMISSIONS.map((p) => (
            <li key={p.key}>
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" className="size-5" checked={config.permissions[p.key]} onChange={(e) => setConfig({ ...config, permissions: { ...config.permissions, [p.key]: e.target.checked } })} />
                {p.label}
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <button type="button" className={cn(button, "accent-fill mt-3")} disabled={save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? "Saving" : "Save setup"}
      </button>
      {saved && <p role="status" className="mt-2 font-mono text-xs">Setup saved.</p>}
      {save.error && <p role="alert" className="mt-2 text-sm text-tie">{message(save.error)}</p>}
    </section>
  );
}

function ActivateStep({ tokenId, status, reason, onChanged }: { tokenId: number; status: string | null; reason: string | null; onChanged: () => void }) {
  const activeFn = useServerFn(setMyAgentActive);
  const change = useMutation({
    mutationFn: (active: boolean) => activeFn({ data: { tokenId, active } }),
    onSuccess: onChanged,
  });
  const states = agentStates({ binding: { mine: true }, session: status ? { status } : null });
  return (
    <section className="panel" aria-labelledby="agent-activate">
      <h2 id="agent-activate" className="stencil text-xs">4. Activate</h2>
      <p className="mt-2 font-mono text-xs">
        Activation: <strong>{ACTIVATION_LABEL[states.activation]}</strong>
        {status === "suspended" && reason === "ownership_changed" ? " · this TEMP left your wallets" : ""}
      </p>
      {status === null ? (
        <p className="mt-2 text-sm">Save the setup above first.</p>
      ) : (
        <button
          type="button"
          className={cn(button, status === "active" ? "" : "accent-fill", "mt-3")}
          disabled={change.isPending}
          onClick={() => change.mutate(status !== "active")}
        >
          {change.isPending ? "Working" : status === "active" ? "Suspend agent" : status === "suspended" ? "Reactivate agent" : "Activate agent"}
        </button>
      )}
      <p className="mt-2 text-xs text-ink-muted">
        Ownership of the TEMP is read from the chain again each time. If the TEMP leaves your wallets the agent is suspended,
        and the next holder starts with a blank setup. Suspending an agent removes its trading commission; reactivating does
        not give it back.
      </p>
      {change.error && <p role="alert" className="mt-2 text-sm text-tie">{message(change.error)}</p>}
    </section>
  );
}

function AuthorityStep({ row }: { row: AgentRow }) {
  const authority = agentTradingAuthority({
    registered: true,
    status: row.session?.status ?? null,
    commissioned: row.session?.commissioned === true,
  });
  const since = row.session?.commissionedAt;
  return (
    <section className="panel" aria-labelledby="agent-authority">
      <h2 id="agent-authority" className="stencil text-xs">5. Trading authority</h2>
      <p className="mt-2 font-mono text-xs">
        Trading authority: <strong>{authority.label}</strong>
        {authority.level === "commissioned" && since ? ` · since ${since.slice(0, 16).replace("T", " · ")} UTC` : ""}
      </p>
      <p className="mt-2 text-sm">{authority.detail}</p>
      <p className="mt-2 text-xs text-ink-muted">
        {AGENT_AUTHORITY_RULE} Until then an order for this TEMP that you did not approve yourself is refused. Orders you
        approve by hand, paper trades, and closing or protective sells are not affected.
      </p>
      <Link to="/live-trading" className={cn(button, "mt-3 inline-flex items-center")}>
        {authority.level === "commissioned" ? "Change in Trading Configuration" : "Commission in Trading Configuration"}
      </Link>
    </section>
  );
}
