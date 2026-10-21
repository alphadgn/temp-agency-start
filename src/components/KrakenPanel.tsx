/** Moved from its own route into the Live trading tab. */
import { useState } from "react";
import { VenueSurface } from "@/components/VenueSurface";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { addKrakenPairs, connectKrakenApiKey, disconnectKraken, krakenStatus } from "@/lib/kraken.functions";
import { checkKrakenKeyPair, cleanKeyText, keyProblemText } from "@/domain/kraken-key";
import { PairPicker, pairLabel } from "@/components/PairPicker";
import { KrakenTradingPairs } from "@/components/KrakenTradingPairs";
import { venueSelectedClass } from "@/lib/venue-style";

/** The browser gives up waiting after this, and says so, rather than spinning forever. */
const CONNECT_TIMEOUT_MS = 90_000;

export function KrakenPanel() {
  const status = useServerFn(krakenStatus);
  const connect = useServerFn(connectKrakenApiKey);
  const disconnect = useServerFn(disconnectKraken);
  const addPairs = useServerFn(addKrakenPairs);
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ["kraken-status"],
    queryFn: () => status({ data: undefined }),
  });
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["kraken-status"] }),
      queryClient.invalidateQueries({ queryKey: ["funds"] }),
      queryClient.invalidateQueries({ queryKey: ["kraken-portfolio"] }),
    ]);

  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [pairs, setPairs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const data = query.data ?? null;
  const keyProblem = checkKrakenKeyPair(cleanKeyText(apiKey), cleanKeyText(apiSecret));
  const ready = keyProblem === null;

  return (
    <VenueSurface venue="kraken" className="border-2 border-line bg-paper p-4 hard-sm sm:p-6">
      <h2 className="font-display text-2xl font-black uppercase tracking-tight">Kraken spot</h2>
      <p className="mt-3 max-w-2xl text-sm text-fg-muted">
        Spot only. Limit orders only. This app never sends leverage and never sends reduce_only,
        which is what keeps the sentence in the approval email true: the most a position can lose is
        exactly what it cost. Kraken markets go through the same assessment, the same Risk
        Supervisor, the same caps and the same approval as Polymarket.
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
            <p>
              {data.canTrade
                ? "This connection can place orders."
                : "This connection is read-only: it cannot place orders."}
            </p>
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
            {data.missingPairs.length > 0 && (
              <div className="border-2 border-line bg-amber p-3" role="alert">
                <p>
                  Your free cash is {data.cashQuote}, so TEMPs buy {data.cashQuote}-quoted pairs.
                  These pairs from your armed strategy are not on your allowed list, so they are
                  refused: {data.missingPairs.map(pairLabel).join(", ")}.
                </p>
                <button
                  type="button"
                  className={`mt-2 border-2 border-line px-3 py-2 text-xs font-bold uppercase tracking-wide ${venueSelectedClass("kraken")}`}
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const r = await addPairs({ data: { pairs: [...data.missingPairs] } });
                      setNotice(r.detail);
                      await refresh();
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Allow {data.missingPairs.map(pairLabel).join(", ")}
                </button>
              </div>
            )}
            <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              className="border-2 border-line px-3 py-2 text-xs uppercase tracking-wide"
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
            <a
              href="#kraken-pairs"
              onClick={(e) => {
                e.preventDefault();
                document.getElementById("kraken-pairs")?.scrollIntoView({ behavior: "smooth", block: "start" });
                history.replaceState(null, "", "#kraken-pairs");
              }}
              className={`border-2 border-line px-3 py-2 text-xs uppercase tracking-wide ${venueSelectedClass("kraken")}`}
            >
              Add pairs
            </a>
            </div>
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            <p className="font-mono text-sm">
              {data.oauthAvailable
                ? "Kraken Connect is configured, but its confirmed scopes are identity and balance only. Until a trading scope is confirmed, orders use the API-key path below."
                : "Kraken Connect is not configured on this deployment, so the guided API-key path below is the only way to connect."}
            </p>
            <p className="text-sm text-fg-muted">
              Create a Kraken key with only the permissions this needs:{" "}
              <strong className="text-fg">query funds</strong>,{" "}
              <strong className="text-fg">query and modify orders</strong>. Nothing else. The secret
              is validated the moment you paste it, encrypted at rest, and never shown, logged or
              returned again.
            </p>
            <label className="block">
              <span className="stencil text-fg-muted">API key</span>
              <input
                className="mt-1 w-full border-2 border-line bg-bg px-3 py-2 font-mono text-sm"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
              />
            </label>
            <label className="block">
              <span className="stencil text-fg-muted">Private key (API secret)</span>
              <input
                type="password"
                className="mt-1 w-full border-2 border-line bg-bg px-3 py-2 font-mono text-sm"
                value={apiSecret}
                onChange={(e) => setApiSecret(e.target.value)}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
              />
            </label>
            <div className="block">
              <span className="stencil text-fg-muted">Pairs TEMPs may trade</span>
              <PairPicker value={pairs} onChange={setPairs} />
              <span className="mt-1 block text-xs text-fg-muted">
                Pick none to allow every pair Kraken lists, or pick the ones you want to trade.
              </span>
            </div>
            {!ready && (apiKey || apiSecret) && keyProblem && (
              <p className="font-mono text-xs text-fg-muted">{keyProblemText(keyProblem)}</p>
            )}
            <button
              type="button"
              className={`border-2 border-line px-4 py-2 text-xs font-bold uppercase tracking-wide disabled:cursor-not-allowed disabled:opacity-50 ${venueSelectedClass("kraken")}`}
              disabled={busy || !ready}
              onClick={async () => {
                setBusy(true);
                setNotice(null);
                try {
                  const result = await Promise.race([
                    connect({
                      data: { accountLabel: "", apiKey, apiSecret, allowlist: pairs.join(", ") },
                    }),
                    new Promise<never>((_, reject) =>
                      setTimeout(() => reject(new Error("timeout")), CONNECT_TIMEOUT_MS),
                    ),
                  ]);
                  setNotice(result.detail);
                  if (result.ok) {
                    setApiKey("");
                    setApiSecret("");
                    await refresh();
                  }
                } catch (e) {
                  setNotice(
                    e instanceof Error && e.message === "timeout"
                      ? "Kraken did not answer in time. Nothing was stored; try again in a minute."
                      : "The connection could not be checked just now. Nothing was stored; try again.",
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "Checking with Kraken…" : "Connect Kraken"}
            </button>
          </div>
        )}
        {notice && <p className="mt-3 font-mono text-sm">{notice}</p>}
      </section>

      {data?.connected && <KrakenTradingPairs onChanged={refresh} />}

      <section className="mt-6 border-2 border-line bg-bg-raised p-5">
        <h2 className="stencil text-fg-muted">What this connection can do</h2>
        <ul className="mt-3 space-y-2 font-mono text-sm">
          <li>
            Read balances and open orders on the account this key belongs to.
          </li>
          <li>
            Place buy limit orders that a holder has approved, pre-flighted with Kraken's own
            validate check.
          </li>
          <li>Nothing else. There is no withdrawal, transfer or sweep path in this codebase.</li>
        </ul>
      </section>
    </VenueSurface>
  );
}
