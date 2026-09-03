import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { DisarmEverything } from "@/components/DisarmEverything";
import {
  removeTradingKey,
  saveTradingKey,
  setTradingEnabled,
  walletStatus,
} from "@/lib/wallet.functions";

export const Route = createFileRoute("/_authenticated/wallet")({
  head: () => ({
    meta: [
      { title: "Wallet — TEMP Agency" },
      {
        name: "description",
        content:
          "The signing key that places approved orders on Polymarket: address, collateral, allowance, and the switch that turns trading off.",
      },
      { property: "og:title", content: "Wallet — TEMP Agency" },
      {
        property: "og:description",
        content: "The signing key is encrypted at rest, never shown again, and can only sign orders.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: WalletPage,
});

function WalletPage() {
  const status = useServerFn(walletStatus);
  const saveKey = useServerFn(saveTradingKey);
  const removeKey = useServerFn(removeTradingKey);
  const setEnabled = useServerFn(setTradingEnabled);
  const queryClient = useQueryClient();

  const query = useQuery({ queryKey: ["wallet-status"], queryFn: () => status({ data: undefined }) });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["wallet-status"] });

  const [privateKey, setPrivateKey] = useState("");
  const [funder, setFunder] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const data = query.data ?? null;

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <p className="stencil text-fg-muted">TEMP Agency — wallet</p>
      <h1 className="mt-1 font-display text-3xl font-black uppercase tracking-tight">The signing key</h1>
      <p className="mt-3 max-w-2xl text-sm text-fg-muted">
        Approval by email means the server signs the order, so it must hold a key. It is encrypted at
        rest with AES-256-GCM under a key this app never returns to a browser, and it can sign exactly
        two things: the venue's auth message and a Polymarket limit order. There is no transfer, no
        withdrawal and no sweep anywhere in this codebase.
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
            <p className="stencil text-fg-muted">Trading switch</p>
            <p className="mt-2 text-sm">
              Trading is <strong>{data.tradingEnabled ? "on" : "off"}</strong>.{" "}
              {data.armedStrategies} {data.armedStrategies === 1 ? "strategy is" : "strategies are"}{" "}
              armed. No order is ever sent while this switch is off, even after an approval.
            </p>
            <button
              type="button"
              disabled={busy || (!data.connected && !data.tradingEnabled)}
              onClick={async () => {
                setBusy(true);
                setNotice(null);
                try {
                  await setEnabled({ data: { enabled: !data.tradingEnabled } });
                  refresh();
                } catch (error) {
                  setNotice(error instanceof Error ? error.message : "That did not complete.");
                } finally {
                  setBusy(false);
                }
              }}
              className="mt-3 border-2 border-line bg-lime px-4 py-2 font-display text-sm font-black uppercase tracking-tight disabled:opacity-60"
            >
              {data.tradingEnabled ? "Switch trading off" : "Switch trading on"}
            </button>
          </section>

          <section className="mt-6 border-2 border-line bg-bg-raised p-4">
            <p className="stencil text-fg-muted">{data.connected ? "Replace the key" : "Store a key"}</p>
            <p className="mt-2 text-sm text-fg-muted">
              Paste a Polygon private key once. It is encrypted immediately, and this page will never
              show it again — not in a field, not in a response, not in a log.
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
    </main>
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
