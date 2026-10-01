import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { connectKrakenApiKey, disconnectKraken, krakenStatus } from "@/lib/kraken.functions";

export const Route = createFileRoute("/_authenticated/kraken")({
  head: () => ({
    meta: [
      { title: "Kraken: TEMP Agency" },
      {
        name: "description",
        content:
          "Connect a Kraken spot account: named scope, pair allowlist, encrypted credentials, and limit orders that still need the same approval as every other trade.",
      },
      { property: "og:title", content: "Kraken: TEMP Agency" },
      {
        property: "og:description",
        content: "Spot only. Limit only. No leverage, no margin, no implicit master account.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: KrakenPage,
});

function KrakenPage() {
  const status = useServerFn(krakenStatus);
  const connect = useServerFn(connectKrakenApiKey);
  const disconnect = useServerFn(disconnectKraken);
  const queryClient = useQueryClient();

  const query = useQuery({ queryKey: ["kraken-status"], queryFn: () => status({ data: undefined }) });
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["kraken-status"] }),
      queryClient.invalidateQueries({ queryKey: ["funds"] }),
      queryClient.invalidateQueries({ queryKey: ["kraken-portfolio"] }),
    ]);

  const [accountLabel, setAccountLabel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [allowlist, setAllowlist] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const data = query.data ?? null;

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <p className="stencil text-fg-muted">TEMP Agency: Kraken</p>
      <h1 className="mt-1 font-display text-3xl font-black uppercase tracking-tight">Kraken spot</h1>
      <p className="mt-3 max-w-2xl text-sm text-fg-muted">
        Spot only. Limit orders only. This app never sends leverage and never sends reduce_only, which
        is what keeps the sentence in the approval email true: the most a position can lose is exactly
        what it cost. Kraken markets go through the same assessment, the same Risk Supervisor, the same
        caps and the same approval as Polymarket.
      </p>

      <section className="mt-8 border-2 border-line bg-bg-raised p-5">
        <h2 className="stencil text-fg-muted">Connection</h2>
        {query.isLoading ? (
          <p className="mt-3 font-mono text-sm">Reading the connection…</p>
        ) : data === null ? (
          <p className="mt-3 font-mono text-sm">The connection could not be read.</p>
        ) : data.connected ? (
          <div className="mt-3 space-y-2 font-mono text-sm">
            <p>
              Connected by {data.connection === "oauth" ? "Kraken Connect" : "API key"} on account{" "}
              <span className="font-bold">{data.accountLabel}</span>.
            </p>
            <p>{data.canTrade ? "This connection can place orders." : "This connection is read-only: it cannot place orders."}</p>
            <p>
              Pairs:{" "}
              {data.allowlist === null
                ? "unrestricted: any listed spot pair is permitted"
                : data.allowlist.length === 0
                  ? "no pair is permitted: the allowlist is empty, which is not the same as unrestricted"
                  : data.allowlist.join(", ")}
            </p>
            <p>
              Spendable cash:{" "}
              {data.balancesUsd === null ? "unknown" : `$${data.balancesUsd.toFixed(2)}`}
            </p>
            {data.balanceDetail && <p className="text-fg-muted">{data.balanceDetail}</p>}
            <button
              type="button"
              className="mt-2 border-2 border-line px-3 py-2 text-xs uppercase tracking-wide"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await disconnect({ data: undefined });
                setBusy(false);
                setNotice("The Kraken credentials were deleted.");
                await refresh();
              }}
            >
              Disconnect Kraken
            </button>
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            <p className="font-mono text-sm">
              {data.oauthAvailable
                ? "Kraken Connect is configured, but its confirmed scopes are identity and balance only. Until a trading scope is confirmed, orders use the API-key path below."
                : "Kraken Connect is not configured on this deployment, so the guided API-key path below is the only way to connect."}
            </p>
            <p className="text-sm text-fg-muted">
              Create a Kraken key with only the permissions this needs: query funds, query and modify
              orders. Nothing else. The secret is validated the moment you paste it, encrypted at rest,
              and never shown, logged or returned again.
            </p>
            <label className="block">
              <span className="stencil text-fg-muted">Account or subaccount in scope</span>
              <input
                className="mt-1 w-full border-2 border-line bg-bg px-3 py-2 font-mono text-sm"
                value={accountLabel}
                onChange={(e) => setAccountLabel(e.target.value)}
                placeholder="e.g. temp-desk"
              />
            </label>
            <label className="block">
              <span className="stencil text-fg-muted">API key</span>
              <input
                className="mt-1 w-full border-2 border-line bg-bg px-3 py-2 font-mono text-sm"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
            </label>
            <label className="block">
              <span className="stencil text-fg-muted">API secret</span>
              <input
                type="password"
                className="mt-1 w-full border-2 border-line bg-bg px-3 py-2 font-mono text-sm"
                value={apiSecret}
                onChange={(e) => setApiSecret(e.target.value)}
              />
            </label>
            <label className="block">
              <span className="stencil text-fg-muted">Pair allowlist</span>
              <input
                className="mt-1 w-full border-2 border-line bg-bg px-3 py-2 font-mono text-sm"
                value={allowlist}
                onChange={(e) => setAllowlist(e.target.value)}
                placeholder="BTC/USD, ETH/USD: leave blank for unrestricted"
              />
              <span className="mt-1 block text-xs text-fg-muted">
                Blank means unrestricted. It is not the same as an empty restriction, which permits
                nothing at all.
              </span>
            </label>
            <button
              type="button"
              className="border-2 border-line bg-lime px-4 py-2 text-xs font-bold uppercase tracking-wide"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setNotice(null);
                const result = await connect({
                  data: { accountLabel, apiKey, apiSecret, allowlist },
                });
                setBusy(false);
                setNotice(result.detail);
                if (result.ok) {
                  setApiKey("");
                  setApiSecret("");
                  await refresh();
                }
              }}
            >
              {busy ? "Checking with Kraken…" : "Connect Kraken"}
            </button>
          </div>
        )}
        {notice && <p className="mt-3 font-mono text-sm">{notice}</p>}
      </section>

      <section className="mt-6 border-2 border-line bg-bg-raised p-5">
        <h2 className="stencil text-fg-muted">What this connection can do</h2>
        <ul className="mt-3 space-y-2 font-mono text-sm">
          <li>Read balances and open orders on the account you named. Never the master account by default.</li>
          <li>Place buy limit orders that a holder has approved, pre-flighted with Kraken's own validate check.</li>
          <li>Nothing else. There is no withdrawal, transfer or sweep path in this codebase.</li>
        </ul>
      </section>
    </main>
  );
}
