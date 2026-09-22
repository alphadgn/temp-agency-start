import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { useAuth } from "@/lib/auth";
import { shortAddress } from "@/domain/chain";
import { linkWallet, listWallets, unlinkWallet, walletChallenge } from "@/lib/chain.functions";
import { cn } from "@/lib/utils";
import metamaskIcon from "@/assets/wallets/metamask.png";
import rabbyIcon from "@/assets/wallets/rabby.png";
import rainbowIcon from "@/assets/wallets/rainbow.png";
import coinbaseIcon from "@/assets/wallets/coinbase.png";
import phantomIcon from "@/assets/wallets/phantom.png";
import trustWalletIcon from "@/assets/wallets/trust-wallet.png";
import okxIcon from "@/assets/wallets/okx.png";

/**
 * Wallet connect, EIP-6963 plus personal_sign, and nothing else. No wallet
 * library. A signature proves the holder controls an address; ownership is read
 * from the contract by myTemps and is never inferred from a signature.
 */

interface Eip1193 {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, handler: (...args: unknown[]) => void): void;
  removeListener?(event: string, handler: (...args: unknown[]) => void): void;
}

interface ProviderInfo {
  readonly uuid: string;
  readonly name: string;
  readonly icon: string | null;
  readonly rdns: string;
}

interface Announced {
  readonly info: ProviderInfo;
  readonly provider: Eip1193;
}

const SIGN_TIMEOUT_MS = 60_000;
const ESCAPE_HATCH_MS = 8_000;
const REVOKE_TIMEOUT_MS = 4_000;

const FOOTER_LINE =
  "TEMP Agency never asks for a seed phrase, a private key, or a token approval. If anything ever does, it is not us.";

const NO_AUTHORITY =
  "One signature proves the address is yours; it costs nothing and grants no permission to move funds or assets. What you own is read from the contract, never from a signature.";

/** Wallets we can name, with a published deep-link format for handhelds. */
const RECOMMENDED: readonly {
  name: string;
  icon: string;
  installUrl: string;
  link: (url: URL) => string | null;
}[] = [
  {
    name: "MetaMask",
    icon: metamaskIcon,
    installUrl: "https://metamask.io/download/",
    link: (u) => `https://metamask.app.link/dapp/${u.host}${u.pathname}`,
  },
  {
    // Rabby on a handheld opens its in-app browser at the address we hand it.
    name: "Rabby Wallet",
    icon: rabbyIcon,
    installUrl: "https://rabby.io/",
    link: (u) => `https://rabby.io/download?dapp=${encodeURIComponent(u.href)}`,
  },
  {
    name: "Rainbow",
    icon: rainbowIcon,
    installUrl: "https://rainbow.me/",
    link: (u) => `https://rnbwapp.com/dapp?url=${encodeURIComponent(u.href)}`,
  },
  {
    name: "Coinbase Wallet",
    icon: coinbaseIcon,
    installUrl: "https://www.coinbase.com/wallet/downloads",
    link: (u) => `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(u.href)}`,
  },
  {
    name: "Phantom",
    icon: phantomIcon,
    installUrl: "https://phantom.com/download",
    link: (u) =>
      `https://phantom.app/ul/browse/${encodeURIComponent(u.href)}?ref=${encodeURIComponent(u.origin)}`,
  },
  {
    name: "Trust Wallet",
    icon: trustWalletIcon,
    installUrl: "https://trustwallet.com/download",
    link: (u) =>
      `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(u.href)}`,
  },
  {
    name: "OKX Wallet",
    icon: okxIcon,
    installUrl: "https://www.okx.com/web3",
    link: (u) =>
      `https://www.okx.com/download?deeplink=${encodeURIComponent(
        `okx://wallet/dapp/url?dappUrl=${encodeURIComponent(u.href)}`,
      )}`,
  },
];

function isHandheld(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  if (/Android|iPhone|iPod|iPad|Mobile|Silk|Opera Mini/i.test(ua)) return true;
  // iPadOS reports itself as a Mac; touch points give it away.
  return /Macintosh/.test(ua) && (navigator.maxTouchPoints ?? 0) > 1;
}

/** personal_sign is specified to take hex. Some wallets silently drop raw text. */
function toHex(message: string): string {
  const bytes = new TextEncoder().encode(message);
  let out = "0x";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

function isCancelled(e: unknown): boolean {
  const code = (e as { code?: number } | null)?.code;
  return code === 4001 || /user rejected|denied|cancell?ed/i.test(String((e as Error)?.message ?? ""));
}

function describe(e: unknown, walletName: string): string {
  if (e instanceof TimeoutError) return e.message;
  if (isCancelled(e)) return "Cancelled. Nothing was signed and nothing changed.";
  const m = e instanceof Error ? e.message : String(e);
  return m || `${walletName} did not complete that request.`;
}

class TimeoutError extends Error {}

function race<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new TimeoutError(message)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/** EIP-6963 discovery. Wallets announce whenever they finish loading. */
function useAnnouncedWallets() {
  const [found, setFound] = useState<Record<string, Announced>>({});

  useEffect(() => {
    const onAnnounce = (event: Event) => {
      const detail = (event as CustomEvent).detail as Announced | undefined;
      if (!detail?.info?.rdns) return;
      setFound((prev) =>
        prev[detail.info.rdns] ? prev : { ...prev, [detail.info.rdns]: detail },
      );
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    return () => window.removeEventListener("eip6963:announceProvider", onAnnounce);
  }, []);

  return useMemo(() => {
    const list = Object.values(found).sort((a, b) => a.info.name.localeCompare(b.info.name));
    if (list.length > 0) return list;
    const legacy =
      typeof window === "undefined"
        ? null
        : (window as unknown as { ethereum?: Eip1193 }).ethereum;
    if (!legacy) return list;
    return [
      {
        info: {
          uuid: "legacy",
          rdns: "legacy",
          name: "Browser wallet — detected, but it did not announce a name",
          icon: null,
        },
        provider: legacy,
      },
    ];
  }, [found]);
}

type Phase = "picking" | "connecting" | "ready" | "signing";

interface FlowState {
  phase: Phase;
  wallet: Announced | null;
  address: string | null;
  nonce: string | null;
  message: string | null;
}

const IDLE: FlowState = {
  phase: "picking",
  wallet: null,
  address: null,
  nonce: null,
  message: null,
};

export function WalletConnect({ className }: { className?: string }) {
  const { user, ready } = useAuth();
  const queryClient = useQueryClient();
  const wallets = useAnnouncedWallets();

  const listFn = useServerFn(listWallets);
  const challengeFn = useServerFn(walletChallenge);
  const linkFn = useServerFn(linkWallet);
  const unlinkFn = useServerFn(unlinkWallet);

  const walletQuery = useQuery({
    queryKey: ["wallets"],
    queryFn: () => listFn(),
    enabled: !!user,
  });
  const verified = walletQuery.data ?? [];

  const [panelOpen, setPanelOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [flow, setFlow] = useState<FlowState>(IDLE);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [waitingLong, setWaitingLong] = useState(false);
  const [activeAccount, setActiveAccount] = useState<string | null>(null);
  const [handheld, setHandheld] = useState(false);

  const disconnectedRef = useRef(false);
  const lastProviderRef = useRef<Announced | null>(null);

  useEffect(() => setHandheld(isHandheld()), []);

  // Quiet reconnect: never eth_requestAccounts on mount, and never after a
  // deliberate Disconnect in this page's lifetime.
  useEffect(() => {
    if (wallets.length === 0 || disconnectedRef.current) return;
    const first = lastProviderRef.current ?? wallets[0]!;
    let live = true;
    void (async () => {
      try {
        const accounts = (await first.provider.request({ method: "eth_accounts" })) as string[];
        if (live && accounts?.[0]) setActiveAccount(accounts[0]);
      } catch {
        /* a wallet that will not answer eth_accounts tells us nothing */
      }
    })();
    return () => {
      live = false;
    };
  }, [wallets]);

  // The account can change in the wallet, underneath us.
  useEffect(() => {
    const subs = wallets.map((w) => {
      const handler = (...args: unknown[]) => {
        const accounts = args[0] as string[] | undefined;
        setActiveAccount(accounts?.[0] ?? null);
      };
      w.provider.on?.("accountsChanged", handler);
      return () => w.provider.removeListener?.("accountsChanged", handler);
    });
    return () => subs.forEach((off) => off());
  }, [wallets]);

  const mismatch = useMemo(() => {
    if (!activeAccount || verified.length === 0) return null;
    const known = verified.some((w) => w.address.toLowerCase() === activeAccount.toLowerCase());
    return known ? null : activeAccount;
  }, [activeAccount, verified]);

  const invalidate = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["wallets"] }),
      queryClient.invalidateQueries({ queryKey: ["held-temps"] }),
    ]);
  }, [queryClient]);

  const closePicker = useCallback(() => {
    setPickerOpen(false);
    setFlow(IDLE);
    setError(null);
    setWaitingLong(false);
  }, []);

  // Body scroll lock while the picker is open, plus Escape.
  useEffect(() => {
    if (!pickerOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closePicker();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", onKey);
    };
  }, [pickerOpen, closePicker]);

  // The escape hatch appears while still waiting, and cancels nothing.
  useEffect(() => {
    if (flow.phase !== "signing" && flow.phase !== "connecting") {
      setWaitingLong(false);
      return;
    }
    const t = setTimeout(() => setWaitingLong(true), ESCAPE_HATCH_MS);
    return () => clearTimeout(t);
  }, [flow.phase]);

  const askChallenge = useCallback(
    async (wallet: Announced, address: string) => {
      const { message, nonce } = await challengeFn({ data: { address } });
      lastProviderRef.current = wallet;
      setActiveAccount(address);
      setFlow({ phase: "ready", wallet, address, nonce, message });
    },
    [challengeFn],
  );

  /** Step one. Connect only — no signature runs in the same go. */
  const connect = useCallback(
    async (wallet: Announced, force: boolean) => {
      setError(null);
      setNotice(null);
      disconnectedRef.current = false;
      setFlow({ ...IDLE, phase: "connecting", wallet });
      try {
        let address: string | undefined;
        if (force) {
          // eth_requestAccounts cannot raise a chooser for a trusted origin.
          try {
            await race(
              wallet.provider.request({
                method: "wallet_revokePermissions",
                params: [{ eth_accounts: {} }],
              }),
              REVOKE_TIMEOUT_MS,
              "revoke timed out",
            );
          } catch {
            /* older wallets do not implement it */
          }
          const permissions = (await race(
            wallet.provider.request({
              method: "wallet_requestPermissions",
              params: [{ eth_accounts: {} }],
            }),
            SIGN_TIMEOUT_MS,
            `${wallet.info.name} never answered. Open it, check for a pending request, and use Sign again.`,
          )) as { caveats?: { type: string; value: unknown }[] }[];
          for (const p of permissions ?? []) {
            for (const c of p.caveats ?? []) {
              if (c.type === "restrictReturnedAccounts" && Array.isArray(c.value)) {
                address = c.value[0] as string;
              }
            }
          }
          if (!address) throw new Error("The wallet returned no account. It may be locked.");
        } else {
          const accounts = (await race(
            wallet.provider.request({ method: "eth_requestAccounts" }),
            SIGN_TIMEOUT_MS,
            `${wallet.info.name} never answered. Open it, check for a pending request, and use Sign again.`,
          )) as string[];
          address = accounts?.[0];
          if (!address) {
            throw new Error(
              "The wallet returned no account. It may be locked — unlock it and try again.",
            );
          }
        }
        await askChallenge(wallet, address);
      } catch (e) {
        setError(describe(e, wallet.info.name));
        setFlow({ ...IDLE, phase: "picking" });
      }
    },
    [askChallenge],
  );

  /** Step two, always from its own tap. The nonce is good for ten minutes. */
  const sign = useCallback(async () => {
    const { wallet, address, nonce, message } = flow;
    if (!wallet || !address || !nonce || !message) return;
    setError(null);
    setFlow((f) => ({ ...f, phase: "signing" }));
    try {
      const signature = (await race(
        wallet.provider.request({
          method: "personal_sign",
          params: [toHex(message), address],
        }),
        SIGN_TIMEOUT_MS,
        `${wallet.info.name} never answered. Open it, check for a pending request, and use Sign again.`,
      )) as string;
      await linkFn({ data: { address, nonce, signature } });
      await invalidate();
      setNotice(`${shortAddress(address)} verified. Your TEMPs are read from the contract.`);
      closePicker();
      setPanelOpen(true);
    } catch (e) {
      setError(describe(e, wallet.info.name));
      setFlow((f) => ({ ...f, phase: "ready" }));
    }
  }, [flow, linkFn, invalidate, closePicker]);

  /** Verify the account the wallet has switched to. */
  const verifySwitched = useCallback(async () => {
    const wallet = lastProviderRef.current ?? wallets[0];
    if (!wallet || !mismatch) return;
    setError(null);
    setPickerOpen(true);
    setFlow({ ...IDLE, phase: "connecting", wallet });
    try {
      await askChallenge(wallet, mismatch);
    } catch (e) {
      setError(describe(e, wallet.info.name));
      setFlow({ ...IDLE, phase: "picking" });
    }
  }, [wallets, mismatch, askChallenge]);

  const disconnect = useCallback(
    async (address: string) => {
      setError(null);
      setNotice(null);
      disconnectedRef.current = true;
      try {
        await unlinkFn({ data: { address } });
        const wallet = lastProviderRef.current ?? wallets[0];
        if (wallet) {
          try {
            await race(
              wallet.provider.request({
                method: "wallet_revokePermissions",
                params: [{ eth_accounts: {} }],
              }),
              REVOKE_TIMEOUT_MS,
              "revoke timed out",
            );
          } catch {
            /* nothing to revoke, or the wallet does not implement it */
          }
        }
        setActiveAccount(null);
        await invalidate();
        setNotice(`${shortAddress(address)} disconnected. Nothing else changed.`);
      } catch (e) {
        setError(e instanceof Error ? e.message : "That wallet could not be disconnected.");
      }
    },
    [unlinkFn, wallets, invalidate],
  );

  const connected = verified.length > 0;
  const url = typeof window === "undefined" ? null : new URL(window.location.href);
  const announcedNames = new Set(wallets.map((w) => w.info.name.toLowerCase()));

  const openPicker = () => {
    setError(null);
    setNotice(null);
    setFlow(IDLE);
    setPickerOpen(true);
  };

  return (
    <div className={cn("relative", className)}>
      {connected ? (
        <button
          type="button"
          onClick={() => setPanelOpen((v) => !v)}
          aria-expanded={panelOpen}
          className="stencil flex items-center gap-2 border-2 border-line bg-paper px-2 py-2 text-[10px] hard-sm sm:px-3 sm:text-xs"
        >
          <span
            aria-hidden
            className={cn(
              "inline-block h-2 w-2 border border-line",
              mismatch ? "bg-tie" : "bg-[color:var(--status-on,#2a5a29)]",
            )}
          />
          {shortAddress(verified[0]!.address)}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => (user ? openPicker() : setPanelOpen((v) => !v))}
          className="stencil border-2 border-line bg-lime px-2 py-2 text-[10px] hard-sm sm:px-3 sm:text-xs"
        >
          Connect wallet
        </button>
      )}

      {panelOpen && (
        <div className="absolute right-0 z-50 mt-2 w-80 max-w-[92vw] border-2 border-line bg-paper p-4 hard-sm">
          <div className="flex items-center justify-between border-b-2 border-line pb-2">
            <span className="stencil text-ink-muted">Wallet</span>
            <button type="button" className="stencil" onClick={() => setPanelOpen(false)}>
              Close
            </button>
          </div>

          {!ready ? null : !user ? (
            <div className="mt-3">
              <p className="text-sm">
                Sign in first. A wallet is linked to your account — it does not replace the login.
              </p>
              <a
                href="/auth"
                className="stencil mt-3 inline-block border-2 border-line bg-lime px-3 py-2 hard-sm"
              >
                Sign in
              </a>
            </div>
          ) : (
            <>
              {mismatch && (
                <div className="mt-3 border-2 border-tie p-2">
                  <p className="font-mono text-xs">
                    Your wallet has switched to {shortAddress(mismatch)} — verify it to act as that
                    address.
                  </p>
                  <button
                    type="button"
                    onClick={() => void verifySwitched()}
                    className="stencil mt-2 border-2 border-line bg-paper px-3 py-2 hard-sm"
                  >
                    Verify {shortAddress(mismatch)}
                  </button>
                </div>
              )}

              <ul className="mt-3 space-y-2">
                {verified.map((w) => (
                  <li key={w.address} className="border-2 border-line-soft p-2">
                    <div className="font-mono text-xs">{shortAddress(w.address)}</div>
                    <div className="stencil text-ink-faint">
                      Verified {new Date(w.verifiedAt).toISOString()}
                    </div>
                    <button
                      type="button"
                      onClick={() => void disconnect(w.address)}
                      className="stencil mt-2 border-2 border-line bg-paper px-2 py-1 hard-sm"
                    >
                      Disconnect
                    </button>
                  </li>
                ))}
                {verified.length === 0 && (
                  <li className="font-mono text-xs text-ink-muted">No wallet verified yet.</li>
                )}
              </ul>

              <button
                type="button"
                onClick={() => {
                  setPanelOpen(false);
                  openPicker();
                }}
                className="stencil mt-3 w-full border-2 border-line bg-lime px-3 py-2 hard-sm"
              >
                {connected ? "Switch wallet" : "Connect wallet"}
              </button>

              {notice && <p className="mt-3 font-mono text-xs text-ink-muted">{notice}</p>}
              {error && (
                <p className="mt-3 border-2 border-tie p-2 font-mono text-xs" role="alert">
                  {error}
                </p>
              )}
              <p className="mt-3 font-mono text-[10px] text-ink-faint">{FOOTER_LINE}</p>
            </>
          )}
        </div>
      )}

      {pickerOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-ink/50 p-4"
            onClick={closePicker}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="wallet-connect-title"
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden border-2 border-line bg-paper hard-sm"
            >
              <div className="flex items-center justify-between border-b-2 border-line px-4 py-3">
                <h2 id="wallet-connect-title" className="font-display text-base uppercase">
                  Connect a wallet
                </h2>
                <button type="button" className="stencil" onClick={closePicker}>
                  Close
                </button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                {error && (
                  <p className="mb-4 border-2 border-tie p-3 font-mono text-xs" role="alert">
                    {error}
                  </p>
                )}

                {!user ? (
                  <div>
                    <p className="text-sm">
                      Sign in first — a wallet is linked to your account.
                    </p>
                    <a
                      href="/auth"
                      className="stencil mt-3 inline-block border-2 border-line bg-lime px-3 py-2 hard-sm"
                    >
                      Sign in
                    </a>
                  </div>
                ) : flow.phase === "ready" || flow.phase === "signing" ? (
                  <div>
                    <p className="font-mono text-sm">
                      Connected as {shortAddress(flow.address ?? "")}
                    </p>
                    <p className="mt-2 text-sm">{NO_AUTHORITY}</p>
                    <button
                      type="button"
                      onClick={() => void sign()}
                      disabled={flow.phase === "signing"}
                      className="stencil mt-4 w-full border-2 border-line bg-lime px-3 py-3 hard-sm disabled:opacity-50"
                    >
                      {flow.phase === "signing"
                        ? `Waiting for ${flow.wallet?.info.name}`
                        : `Sign in with ${flow.wallet?.info.name}`}
                    </button>

                    {waitingLong && flow.phase === "signing" && (
                      <div className="mt-4 border-2 border-line-soft p-3">
                        <p className="font-mono text-xs text-ink-muted">
                          Still waiting. Nothing has been cancelled.
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setFlow((f) => ({ ...f, phase: "ready" }));
                              setWaitingLong(false);
                            }}
                            className="stencil border-2 border-line bg-paper px-3 py-2 hard-sm"
                          >
                            Ask again
                          </button>
                          {handheld && url && (
                            <a
                              href={
                                RECOMMENDED.find(
                                  (r) =>
                                    flow.wallet?.info.name
                                      .toLowerCase()
                                      .includes(r.name.toLowerCase()),
                                )?.link(url) ?? url.href
                              }
                              className="stencil border-2 border-line bg-paper px-3 py-2 hard-sm"
                            >
                              Open in {flow.wallet?.info.name}
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setFlow(IDLE);
                              setWaitingLong(false);
                            }}
                            className="stencil border-2 border-line bg-paper px-3 py-2 hard-sm"
                          >
                            Start over
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div>
                    <p className="text-sm">{NO_AUTHORITY}</p>

                    <div className="stencil mt-4 text-ink-muted">Installed</div>
                    <ul className="mt-2 space-y-2">
                      {wallets.map((w) => (
                        <li key={w.info.rdns}>
                          <button
                            type="button"
                            disabled={flow.phase === "connecting"}
                            onClick={() => void connect(w, connected)}
                            className="flex w-full items-center gap-3 border-2 border-line bg-paper px-3 py-3 text-left hard-sm disabled:opacity-50"
                          >
                            {w.info.icon ? (
                              <img src={w.info.icon} alt="" className="h-6 w-6" />
                            ) : (
                              <Monogram name={w.info.name} />
                            )}
                            <span className="font-mono text-xs">{w.info.name}</span>
                            {flow.phase === "connecting" && flow.wallet?.info.rdns === w.info.rdns && (
                              <span className="stencil ml-auto text-ink-muted">Waiting</span>
                            )}
                          </button>
                        </li>
                      ))}
                      {wallets.length === 0 && (
                        <li className="font-mono text-xs text-ink-muted">
                          No wallet announced itself in this browser.
                        </li>
                      )}
                    </ul>

                    <div className="stencil mt-5 text-ink-muted">Recommended</div>
                    <ul className="mt-2 space-y-2">
                      {RECOMMENDED.filter(
                        (r) => !announcedNames.has(r.name.toLowerCase()),
                      ).map((r) => {
                        const href = handheld && url ? r.link(url) : null;
                        return (
                          <li key={r.name}>
                            <div className="flex items-center gap-3 border-2 border-line-soft bg-paper px-3 py-3">
                              <img src={r.icon} alt="" className="h-8 w-8 object-contain" />
                              <span className="font-mono text-xs">{r.name}</span>
                              <span className="ml-auto flex items-center gap-2">
                                {href && (
                                  <a
                                    href={href}
                                    className="stencil border-2 border-line bg-paper px-2 py-1 hard-sm"
                                  >
                                    Open app
                                  </a>
                                )}
                                <a
                                  href={r.installUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="stencil px-2 py-1 underline decoration-2 underline-offset-4"
                                >
                                  Install ↗
                                </a>
                              </span>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>

              <p className="border-t-2 border-line px-4 py-3 font-mono text-[10px] text-ink-faint">
                {FOOTER_LINE}
              </p>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

function Monogram({ name }: { name: string }) {
  return (
    <span
      aria-hidden
      className="flex h-8 w-8 items-center justify-center border-2 border-line bg-ink font-mono text-xs text-background"
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}
