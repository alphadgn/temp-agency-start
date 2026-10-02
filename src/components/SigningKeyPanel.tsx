/** Moved from its own route into the Live trading tab. */
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { DisarmEverything } from "@/components/DisarmEverything";
import { removeTradingKey, saveTradingKey, walletStatus } from "@/lib/wallet.functions";

export function SigningKeyPanel() {
  const status = useServerFn(walletStatus);
  const saveKey = useServerFn(saveTradingKey);
  const removeKey = useServerFn(removeTradingKey);
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ["wallet-status"],
    queryFn: () => status({ data: undefined }),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["wallet-status"] });

  const [privateKey, setPrivateKey] = useState("");
  const [funder, setFunder] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const data = query.data ?? null;

  return (
    <section className="border-2 border-line bg-paper p-4 hard-sm sm:p-6">
      <h2 className="font-display text-2xl font-black uppercase tracking-tight">The signing key</h2>
      <p className="mt-3 max-w-2xl text-sm text-fg-muted">
        Approval by email means the server signs the order, so it must hold a key. It is encrypted
        at rest with AES-256-GCM under a key this app never returns to a browser, and it can sign
        exactly two things: the venue's auth message and a Polymarket limit order. There is no
        transfer, no withdrawal and no sweep anywhere in this codebase.
      </p>

      {query.isLoading ? (
        <p className="mt-8 font-mono text-sm text-fg-muted">Reading the venue…</p>
      ) : query.isError ? (
        <p className="mt-8 font-mono text-sm text-tie">The wallet status could not be read.</p>
      ) : data ? (
        <>
          <section className="mt-8 grid grid-cols-1 border-2 border-line sm:grid-cols-3">
            <Tile label="Address" value={data.address ?? "none stored"} mono />
            <Tile
              label="USDC collateral"
              value={data.usdc === null ? "unpriced" : `$${data.usdc.toFixed(2)}`}
              mono
            />
            <Tile
              label="Exchange allowance"
              value={data.allowanceOk === null ? "unknown" : data.allowanceOk ? "set" : "not set"}
              mono
            />
          </section>
          {data.note ? <p className="mt-2 font-mono text-xs text-fg-muted">{data.note}</p> : null}

          <section className="mt-8 border-2 border-line bg-bg-raised p-4">
            <p className="stencil text-fg-muted">Trading</p>
            <p className="mt-2 text-sm">
              Trading is <strong>{data.tradingState}</strong>. {data.armedStrategies}{" "}
              {data.armedStrategies === 1 ? "strategy is" : "strategies are"} armed. Pause, stop and
              Automatic live in the trading control at the top of every page.
            </p>
          </section>

          <section className="mt-6 border-2 border-line bg-bg-raised p-4">
            <p className="stencil text-fg-muted">
              {data.connected ? "Replace the key" : "Store a key"}
            </p>
            <p className="mt-2 text-sm text-fg-muted">
              Paste a Polygon private key once. It is encrypted immediately, and this page will
              never show it again: not in a field, not in a response, not in a log.
            </p>
            <label className="mt-3 block font-mono text-xs text-fg-muted" htmlFor="pk">
              Private key (64 hex characters)
            </label>
            <input
              id="pk"
              type="password"
              autoComplete="off"
              value={privateKey}
              onChange={(e) => setPrivateKey(e.target.value)}
              className="mt-1 w-full border-2 border-line bg-bg px-3 py-2 font-mono text-sm"
            />
            <label className="mt-3 block font-mono text-xs text-fg-muted" htmlFor="funder">
              Funder address (optional, for a Polymarket proxy wallet)
            </label>
            <input
              id="funder"
              type="text"
              autoComplete="off"
              value={funder}
              onChange={(e) => setFunder(e.target.value)}
              className="mt-1 w-full border-2 border-line bg-bg px-3 py-2 font-mono text-sm"
            />
            <button
              type="button"
              disabled={busy || privateKey.trim().length === 0}
              onClick={async () => {
                setBusy(true);
                setNotice(null);
                try {
                  const saved = await saveKey({
                    data: {
                      privateKey: privateKey.trim(),
                      funderAddress: funder.trim(),
                      signatureType: funder.trim() ? 2 : 0,
                    },
                  });
                  setPrivateKey("");
                  setNotice(`Stored. The venue sees ${saved.address}.`);
                  refresh();
                } catch (error) {
                  setNotice(error instanceof Error ? error.message : "The key was not stored.");
                } finally {
                  setBusy(false);
                }
              }}
              className="mt-3 border-2 border-line bg-lime px-4 py-2 font-display text-sm font-black uppercase tracking-tight disabled:opacity-60"
            >
              {busy ? "Working…" : "Encrypt and store"}
            </button>
            {data.connected ? (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setNotice(null);
                  try {
                    await removeKey({ data: undefined });
                    setNotice("The key is deleted and trading is off.");
                    refresh();
                  } catch {
                    setNotice("That did not complete.");
                  } finally {
                    setBusy(false);
                  }
                }}
                className="mt-3 ml-3 border-2 border-line bg-bg px-4 py-2 font-display text-sm font-black uppercase tracking-tight disabled:opacity-60"
              >
                Remove the key
              </button>
            ) : null}
            {notice ? <p className="mt-3 font-mono text-xs text-fg-muted">{notice}</p> : null}
          </section>

          <div className="mt-6">
            <DisarmEverything onDone={refresh} />
          </div>
        </>
      ) : null}
    </section>
  );
}

function Tile({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="border-line p-4 [&:not(:last-child)]:border-b-2 sm:[&:not(:last-child)]:border-b-0 sm:[&:not(:last-child)]:border-r-2">
      <p className="stencil text-fg-muted">{label}</p>
      <p className={`mt-1 break-all text-sm ${mono ? "font-mono" : ""}`}>{value}</p>
    </div>
  );
}
