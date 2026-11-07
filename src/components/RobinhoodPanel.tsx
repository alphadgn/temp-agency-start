import { useState } from "react";
import { VenueSurface } from "@/components/VenueSurface";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { connectRobinhood, disconnectRobinhood, robinhoodStatus, verifyRobinhood } from "@/lib/venues.functions";
import { MoneyMode } from "@/components/MoneyMode";
import { CredentialPostureList } from "@/components/CredentialPostureList";
import { venueSelectedClass } from "@/lib/venue-style";

/** Same pattern as the Kraken panel: paste a key, verify, disconnect. */
export function RobinhoodPanel() {
  const qc = useQueryClient();
  const status = useServerFn(robinhoodStatus);
  const verify = useServerFn(verifyRobinhood);
  const connect = useServerFn(connectRobinhood);
  const disconnect = useServerFn(disconnectRobinhood);
  const [apiKey, setApiKey] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const q = useQuery({ queryKey: ["robinhood-status"], queryFn: () => status() });
  const v = useMutation({ mutationFn: () => verify() });
  const c = useMutation({
    mutationFn: () => connect({ data: { apiKey, privateKey } }),
    onSuccess: (r) => {
      if (r.ok) {
        setApiKey("");
        setPrivateKey("");
      }
      void qc.invalidateQueries({ queryKey: ["robinhood-status"] });
    },
  });
  const d = useMutation({
    mutationFn: () => disconnect(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["robinhood-status"] }),
  });
  const cap = q.data;

  return (
    <VenueSurface venue="robinhood" className="panel p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base">Robinhood</h2>
        {cap?.posture ? <MoneyMode mode={cap.posture.liveEnabled ? "live" : "paper"} /> : null}
      </div>
      <p className="mt-2 font-mono text-xs">{q.isLoading ? "Checking the stored key..." : cap?.posture.entered ? `Key stored${cap.accountLabel ? `: ${cap.accountLabel}` : ""}` : "No key stored"}</p>
      {cap?.posture && <CredentialPostureList posture={cap.posture} />}

      {!q.isLoading && !cap?.posture.entered && (
        <form
          className="mt-3 grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            c.mutate();
          }}
        >
          <label className="grid gap-1 font-mono text-[11px]">
            API key
            <input
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              autoComplete="off"
              placeholder="rh-api-..."
              className="border-2 border-line bg-raised px-2 py-1 text-xs"
            />
          </label>
          <label className="grid gap-1 font-mono text-[11px]">
            Private key (base64 Ed25519)
            <input
              type="password"
              value={privateKey}
              onChange={(e) => setPrivateKey(e.target.value)}
              autoComplete="off"
              className="border-2 border-line bg-raised px-2 py-1 text-xs"
            />
          </label>
          <p className="text-[11px] text-ink-muted">
            Create the credential in Robinhood's crypto settings (web classic). Enable read actions and place/cancel
            orders only. The key is checked with a read-only call before it is stored, encrypted, and it is never shown
            again.
          </p>
          <button
            type="submit"
            disabled={c.isPending || !apiKey || !privateKey}
            className={`w-fit border-2 border-line px-3 py-1 font-mono text-xs disabled:opacity-50 ${venueSelectedClass("robinhood")}`}
          >
            {c.isPending ? "Checking with Robinhood..." : "Connect"}
          </button>
          {c.data && <p className={`font-mono text-[11px] ${c.data.ok ? "" : "text-tie"}`}>{c.data.detail}</p>}
        </form>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!cap?.posture.entered || v.isPending}
          onClick={() => v.mutate()}
          className="border-2 border-line bg-paper px-3 py-1 font-mono text-xs disabled:opacity-50"
        >
          Verify
        </button>
        <button
          type="button"
          disabled={!cap?.posture.entered || d.isPending}
          onClick={() => d.mutate()}
          className="border-2 border-line bg-paper px-3 py-1 font-mono text-xs disabled:opacity-50"
        >
          Disconnect
        </button>
      </div>
      {v.data && <p className="mt-2 font-mono text-[11px]">{v.data.detail}</p>}
    </VenueSurface>
  );
}
