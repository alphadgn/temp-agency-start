import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { VenueSurface } from "@/components/VenueSurface";
import { MoneyMode } from "@/components/MoneyMode";
import { CredentialPostureList } from "@/components/CredentialPostureList";
import { connectKalshi, disconnectKalshi, kalshiStatus } from "@/lib/kalshi.functions";
import { venueSelectedClass } from "@/lib/venue-style";

const usd = (n: number | null) => (n === null ? "unknown" : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

/** Paste the Kalshi API key ID and private key; checked read-only, stored encrypted, never shown again. */
export function KalshiPanel() {
  const qc = useQueryClient();
  const status = useServerFn(kalshiStatus);
  const connect = useServerFn(connectKalshi);
  const disconnect = useServerFn(disconnectKalshi);
  const [keyId, setKeyId] = useState("");
  const [pem, setPem] = useState("");
  const q = useQuery({ queryKey: ["kalshi-status"], queryFn: () => status() });
  const c = useMutation({
    mutationFn: () => connect({ data: { keyId, pem } }),
    onSuccess: (r) => {
      if (r.ok) {
        setKeyId("");
        setPem("");
      }
      void qc.invalidateQueries({ queryKey: ["kalshi-status"] });
    },
  });
  const d = useMutation({ mutationFn: () => disconnect(), onSuccess: () => qc.invalidateQueries({ queryKey: ["kalshi-status"] }) });
  const s = q.data;
  return (
    <VenueSurface venue="kalshi" className="panel p-4" id="kalshi">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base">Kalshi</h2>
        {s?.posture ? <MoneyMode mode={s.posture.liveEnabled ? "live" : "paper"} /> : null}
      </div>
      <p className="mt-2 font-mono text-xs">{q.isLoading ? "Checking the stored key..." : s?.posture.entered ? `Key stored · ${s.accountLabel} · ${s.keyType === "ed25519" ? "Ed25519" : "RSA"}` : "No key stored"}</p>
      {s?.posture && <CredentialPostureList posture={s.posture} />}
      {s?.posture.entered && (
        <p className="mt-2 font-mono text-xs">
          Perps snapshot from when the key was saved: {s.perpsEnabled === true ? "enabled" : s.perpsEnabled === false ? "not enabled for this account" : "unknown"}. Balance is not read on this screen.
        </p>
      )}
      {s?.connected && <p className="mt-2 text-[11px]">{s.permissions}</p>}
      {s?.error && <p className="mt-2 font-mono text-[11px] text-tie">{s.error}</p>}
      {!s?.connected && (
        <form className="mt-3 grid gap-2" onSubmit={(e) => { e.preventDefault(); c.mutate(); }}>
          <label className="grid gap-1 font-mono text-[11px]">
            API key ID
            <input value={keyId} onChange={(e) => setKeyId(e.target.value)} autoComplete="off" placeholder="a952bcbe-..." className="border-2 border-line bg-raised px-2 py-1 text-xs" />
          </label>
          <label className="grid gap-1 font-mono text-[11px]">
            Private key (PEM, RSA or Ed25519)
            <textarea value={pem} onChange={(e) => setPem(e.target.value)} autoComplete="off" spellCheck={false} rows={5} placeholder="-----BEGIN PRIVATE KEY-----" className="border-2 border-line bg-raised px-2 py-1 font-mono text-[11px]" />
          </label>
          <p className="text-[11px]">
            Create a key on Kalshi under Account, API Keys. It is checked with a read-only balance call before it is stored, encrypted, and it is never shown again.
          </p>
          <button type="submit" disabled={c.isPending || !keyId || !pem} className={`min-h-11 w-fit border-2 border-line px-3 py-1 font-mono text-xs disabled:opacity-50 ${venueSelectedClass("kalshi")}`}>
            {c.isPending ? "Checking with Kalshi..." : "Connect"}
          </button>
          {c.data && !c.data.ok && <p className="font-mono text-[11px] text-tie">{c.data.detail}</p>}
          {c.data && c.data.ok && <p className="font-mono text-[11px]">Connected. Cash {usd(c.data.balanceUsd)}.</p>}
        </form>
      )}
      {s?.connected && (
        <button type="button" disabled={d.isPending} onClick={() => d.mutate()} className="mt-3 min-h-11 border-2 border-line bg-paper px-3 py-1 font-mono text-xs text-ink disabled:opacity-50">
          Disconnect
        </button>
      )}
    </VenueSurface>
  );
}
