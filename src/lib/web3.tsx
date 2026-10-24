import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { createSiweMessage } from "viem/siwe";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { myTemps } from "@/lib/chain.functions";
import { siweNonce, siweSignIn } from "@/lib/siwe.functions";
import { SIGN_IN_STATEMENT, walletOfUser } from "@/domain/wallet-auth";
import {
  flowCodeOf,
  flowText,
  markWalletLoaded,
  setWalletFlow,
  setWalletIdentity,
  type SignupProfile,
  type WalletIntent,
  safeNext,
  useWalletDialogRequest,
  useWalletSlots,
} from "@/lib/wallet-slots";
import { cn } from "@/lib/utils";
import {
  injectedHandoffUrl,
  injectedWalletIdentity,
  isStandaloneDisplay,
  openLinkFor,
  parsePendingPairing,
  RABBY_WC_LINKS,
  walletConnectLinkFor,
  walletForegroundLink,
  type PendingPairing,
} from "@/domain/wallet-links";
import {
  accountsOnChain,
  approvedEip155Chains,
  describeApproved,
  listedEip155Chains,
  pickSignInChain,
  sessionAllowsMethod,
  type SessionNamespaces,
} from "@/domain/wc-session";
import { reownPairing } from "@/lib/reown.functions";
import { useConfirm } from "@/components/ConfirmDialog";
import { readOpenTradeCounts } from "@/lib/open-trades.functions";
import { signOutLines, type OpenTradeCounts } from "@/domain/open-trades";

/**
 * The staff entrance: wallet connect and sign-in, ported from the original
 * TEMP Agency app. No connector library. Wallets are discovered with EIP-6963,
 * so the picker lists what the holder actually has installed, with each
 * wallet's own name and icon; a legacy `window.ethereum` is the fallback.
 *
 * Connecting asks the wallet for an account; the EIP-4361 message goes to the
 * wallet straight after, and signing it is the login. The signature is checked
 * on the server (src/lib/siwe.server.ts) before a session is opened. Nothing
 * else in the app ever asks the wallet to sign.
 *
 * States handled, because all of them happen: no wallet, several wallets,
 * connection cancelled, signature refused, wallet silent, wallet locked,
 * account switched mid-session, and a phone with no wallet in the browser.
 */

/* ------------------------------------------------------------------ EIP-1193 */

interface Eip1193 {
  request(args: { method: string; params?: unknown[] | undefined }): Promise<unknown>;
  /** How long a request may wait for an answer: longer when the answer comes back from another app. */
  readonly timeoutMs?: number;
  on?(event: string, handler: (...args: never[]) => void): void;
  removeListener?(event: string, handler: (...args: never[]) => void): void;
}

interface ProviderInfo {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
}

interface Discovered {
  info: ProviderInfo;
  provider: Eip1193;
}

/** Suggested when not installed. A neutral monogram, no third-party artwork. */
const RECOMMENDED = [
  { name: "MetaMask", rdns: "io.metamask", url: "https://metamask.io/download/", tint: "#e2761b" },
  { name: "Rabby Wallet", rdns: "io.rabby", url: "https://rabby.io/", tint: "#7084ff" },
  { name: "Rainbow", rdns: "me.rainbow", url: "https://rainbow.me/", tint: "#001e59" },
  {
    name: "Coinbase Wallet",
    rdns: "com.coinbase.wallet",
    url: "https://www.coinbase.com/wallet/downloads",
    tint: "#0052ff",
  },
  { name: "Phantom", rdns: "app.phantom", url: "https://phantom.com/download", tint: "#ab9ff2" },
  {
    name: "Trust Wallet",
    rdns: "com.trustwallet.app",
    url: "https://trustwallet.com/download",
    tint: "#3375bb",
  },
  { name: "OKX Wallet", rdns: "com.okex.wallet", url: "https://www.okx.com/web3", tint: "#000000" },
] as const;

/**
 * On a phone there is usually no injected wallet: the wallet is an app, not a
 * browser extension. The way in is to ask the wallet app to open this page in
 * its own browser, where the provider exists. Only published link formats:
 * see src/domain/wallet-links.ts for each wallet's format and its source.
 */
function walletBrowserLink(rdns: string, here: string): string | null {
  const open = openLinkFor(rdns, here);
  return open?.kind === "deeplink" ? open.href : null;
}

/**
 * One suggested wallet on a phone: "Open in <wallet>" first, always. iOS
 * cannot tell whether an app is installed, so it never guesses "Install";
 * the download page is a small link underneath.
 *
 * When this browser already has that wallet injected (inside Rabby's or
 * MetaMask's own browser), the same row connects to it directly instead.
 * In a saved Home Screen app a wallet that pairs over WalletConnect pairs,
 * so the session lands in the app's own storage.
 */
type PairingLinks = Record<string, { native: string | null; universal: string | null }>;

function RecommendedRow({
  entry,
  here,
  handheld,
  paired,
  standalone,
  injected,
  busy,
  disabled,
  onPair,
  onConnect,
}: {
  entry: (typeof RECOMMENDED)[number];
  here: string;
  handheld: boolean;
  /** WalletConnect pairing is available for this wallet (Reown registry link + project id). */
  paired: boolean;
  standalone: boolean;
  /** This wallet's provider, when it is injected in this browser. */
  injected: Discovered | null;
  busy: boolean;
  disabled: boolean;
  onPair: (rdns: string, label: string) => void;
  onConnect: (provider: Eip1193, label: string, rdns?: string) => void;
}) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState<"idle" | "ok" | "err">("idle");
  const open = here !== "" ? openLinkFor(entry.rdns, here) : null;
  const rowCls = "flex min-h-11 w-full items-center gap-3 border-2 border-transparent px-3 py-2 text-left transition-colors hover:border-line-soft hover:bg-sunk disabled:opacity-50";
  const label = (
    <>
      <Monogram label={entry.name.slice(0, 1)} tint={entry.tint} />
      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink-muted">{entry.name}</span>
    </>
  );
  return (
    <li>
      {injected !== null ? (
        <button type="button" disabled={disabled} onClick={() => onConnect(injected.provider, entry.name, entry.rdns)} className={rowCls}>
          {label}
          <span className="stencil shrink-0 text-ink-faint">{busy ? "…" : "Connect"}</span>
        </button>
      ) : !handheld ? (
        <a href={entry.url} target="_blank" rel="noopener noreferrer" className={rowCls}>
          {label}
          <span className="stencil shrink-0 text-ink-faint">Get it ↗</span>
        </a>
      ) : standalone && paired ? (
        <button type="button" disabled={disabled} onClick={() => onPair(entry.rdns, entry.name)} className={rowCls}>
          {label}
          <span className="stencil shrink-0 text-ink-faint">Open in {entry.name.replace(/ Wallet$/, "")} ↗</span>
        </button>
      ) : open?.kind === "deeplink" ? (
        <a href={open.href} className={rowCls}>
          {label}
          <span className="stencil shrink-0 text-ink-faint">Open in {entry.name.replace(/ Wallet$/, "")} ↗</span>
        </a>
      ) : paired ? (
        <button type="button" disabled={disabled} onClick={() => onPair(entry.rdns, entry.name)} className={rowCls}>
          {label}
          <span className="stencil shrink-0 text-ink-faint">Open in {entry.name.replace(/ Wallet$/, "")} ↗</span>
        </button>
      ) : (
        <button type="button" onClick={() => setShown((v) => !v)} aria-expanded={shown} className={rowCls}>
          {label}
          <span className="stencil shrink-0 text-ink-faint">Open in {entry.name.replace(/ Wallet$/, "")}</span>
        </button>
      )}
      {handheld && shown && open?.kind === "manual" && (
        <div className="mx-3 mb-2 border-l-2 border-line-soft pl-2.5">
          <p className="text-xs leading-relaxed text-ink-muted">{open.steps}</p>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard
                ?.writeText(here)
                .then(() => setCopied("ok"))
                .catch(() => setCopied("err"));
              if (!navigator.clipboard) setCopied("err");
            }}
            className={cn(SMALL, "mt-2 min-h-11 bg-paper")}
          >
            {copied === "ok" ? "Link copied" : "Copy link"}
          </button>
          {copied === "err" && <p className="mt-1 text-xs text-tie">Couldn&rsquo;t copy. Press and hold the address above to copy it.</p>}
        </div>
      )}
      {handheld && (
        <a href={entry.url} target="_blank" rel="noopener noreferrer" className="ml-14 inline-flex min-h-8 items-center font-mono text-[11px] text-ink-muted underline">
          Don&rsquo;t have it? Install
        </a>
      )}
    </li>
  );
}

/**
 * `personal_sign` takes hex. Desktop wallets accept plain text, but MetaMask's
 * mobile browser can accept a raw multi-line string and never show a prompt.
 * The wallet decodes it and shows the same text; the signed bytes are identical.
 */
function hexMessage(text: string): string {
  let out = "0x";
  for (const byte of new TextEncoder().encode(text)) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}

/** A wallet that took the request and never came back. */
class WalletSilent extends Error {
  constructor(readonly method: string) {
    super(`${method} was never answered.`);
    this.name = "WalletSilent";
  }
}

/**
 * What the sheet says when sign-in fails: always the wallet's or server's own
 * words, in red. Nothing in this flow fails without a visible line.
 */
function walletErrorText(thrown: unknown, label: string): string {
  const err = (thrown ?? {}) as { code?: number; message?: string };
  const raw = typeof err.message === "string" ? flowText(err.message.trim()) : "";
  if (thrown instanceof WalletSilent) return `${label} never answered: ${raw} Open it, check for a pending request, and try again.`;
  if (err.code === 4001) return `You cancelled in ${label}. Nothing was signed and nothing changed.${raw ? ` (${label} said: "${raw}")` : ""}`;
  if (err.code === -32002) return `${label} already has a request waiting. Open its prompt and answer it.${raw ? ` (${label} said: "${raw}")` : ""}`;
  if (err.code === 4100) return `${label} has not given this site access yet: ${raw || "unauthorized"}`;
  const chainMiss = /Missing or invalid\.? request\(\) chainId: (eip155:\d+)/.exec(raw);
  if (chainMiss) {
    return `${label} did not approve the network this request was sent on (${chainMiss[1]}), so WalletConnect refused to send it. Nothing was signed. Start over to connect again.`;
  }
  return raw || `Could not complete sign-in with ${label}. The wallet gave no reason.`;
}


/** Long enough for an app switch and a considered tap, and no longer. */
const WALLET_TIMEOUT_MS = 60_000;
/**
 * A WalletConnect answer comes back after an app switch, and iOS pauses a
 * backgrounded page, so its clock is wall time spent in the wallet.
 */
const PAIR_TIMEOUT_MS = 5 * 60_000;
/**
 * Hands a link to the wallet app. The end-to-end test, which has no wallet
 * app to switch to, records the link through `__openWalletApp` instead;
 * any page script could navigate anyway, so this grants nothing.
 */
function openWalletApp(href: string): void {
  const seam = (window as { __openWalletApp?: (href: string) => void }).__openWalletApp;
  if (typeof seam === "function") seam(href);
  else window.location.href = href;
}

/** A WalletConnect sign-in waiting to be finished when the holder comes back. Device-local only. */
const PENDING_KEY = "temp-agency.wc-pending";
function readPending(): PendingPairing | null {
  try {
    return parsePendingPairing(window.localStorage.getItem(PENDING_KEY), Date.now());
  } catch {
    return null;
  }
}
function writePending(p: PendingPairing | null): void {
  try {
    if (p) window.localStorage.setItem(PENDING_KEY, JSON.stringify(p));
    else window.localStorage.removeItem(PENDING_KEY);
  } catch {
    /* private mode: resume after a reload is not possible, the in-memory flow still is */
  }
}

/** When to stop looking like everything is fine and offer a way out. */
const WALLET_SLOW_MS = 8_000;

function ask<T>(provider: Eip1193, method: string, params?: unknown[]): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new WalletSilent(method)), provider.timeoutMs ?? WALLET_TIMEOUT_MS);
    provider.request({ method, params }).then(
      (value) => {
        clearTimeout(timer);
        resolve(value as T);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

interface Permission {
  parentCapability?: string;
  caveats?: { type?: string; value?: unknown }[];
}

/**
 * Drop the wallet's standing grant for this site (EIP-2255). Without it, the
 * next connect answers instantly with the account just signed out of, and a
 * second account can never be reached. Wallets without it reject; that is
 * fine. Never allowed to hold sign-out hostage.
 */
function forget(provider: Eip1193): Promise<void> {
  return new Promise<void>((resolve) => {
    const done = window.setTimeout(resolve, 4_000);
    const settle = () => {
      window.clearTimeout(done);
      resolve();
    };
    try {
      provider
        .request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] })
        .then(settle, settle);
    } catch {
      settle();
    }
  });
}

/**
 * Which account. `eth_requestAccounts` cannot raise a chooser for a site the
 * wallet already trusts; `wallet_requestPermissions` always prompts, and names
 * the account picked. Used when the holder asked to switch.
 */
async function chooseAccount(provider: Eip1193, chooser: boolean): Promise<string | null> {
  if (chooser) {
    try {
      const granted = await ask<Permission[]>(provider, "wallet_requestPermissions", [
        { eth_accounts: {} },
      ]);
      const picked = granted
        ?.find((entry) => entry.parentCapability === "eth_accounts")
        ?.caveats?.find((caveat) => caveat.type === "restrictReturnedAccounts")?.value;
      if (Array.isArray(picked) && typeof picked[0] === "string") return picked[0];
    } catch (thrown) {
      // A cancelled chooser is the holder's answer, not a wallet that cannot.
      if ((thrown as { code?: number }).code === 4001) throw thrown;
      if (thrown instanceof WalletSilent) throw thrown;
    }
  }
  const accounts = await ask<string[]>(provider, "eth_requestAccounts");
  return accounts?.[0] ?? null;
}

/** The chain the message names: the wallet's own when the server accepts it. */
const SIGN_IN_CHAINS = new Set([4663, 1]);

async function signInChain(provider: Eip1193): Promise<number> {
  try {
    const raw = await ask<string>(provider, "eth_chainId");
    const id = Number.parseInt(raw, 16);
    return SIGN_IN_CHAINS.has(id) ? id : 1;
  } catch {
    return 1;
  }
}

function short(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** A local SVG monogram for a wallet that did not supply its own icon. No external request. */
function monogramIcon(name: string): string {
  const letter = (name.trim()[0] ?? "?").toUpperCase().replace(/[^A-Z0-9?]/g, "?");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#7084ff"/><text x="16" y="22" font-family="monospace" font-size="18" font-weight="700" text-anchor="middle" fill="#ffffff">${letter}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/** Which wallet was used last, so a reload reconnects to the same one. */
const LAST_WALLET_KEY = "temp-agency:wallet-rdns";

function readLastWallet(): string | null {
  try {
    return window.localStorage.getItem(LAST_WALLET_KEY);
  } catch {
    return null;
  }
}

function writeLastWallet(rdns: string | null) {
  try {
    if (rdns) window.localStorage.setItem(LAST_WALLET_KEY, rdns);
    else window.localStorage.removeItem(LAST_WALLET_KEY);
  } catch {
    /* private mode: reconnecting picks the first wallet instead */
  }
}

/* -------------------------------------------------------------- discovery */

function useDiscovery(): { wallets: Discovered[]; legacy: Eip1193 | null } {
  const [wallets, setWallets] = useState<Discovered[]>([]);
  const [legacy, setLegacy] = useState<Eip1193 | null>(null);

  useEffect(() => {
    const seen = new Map<string, Discovered>();
    const publish = () => setWallets([...seen.values()].sort((a, b) => a.info.name.localeCompare(b.info.name)));
    const onAnnounce = (event: Event) => {
      const detail = (event as CustomEvent<Discovered>).detail;
      if (!detail?.info?.rdns || !detail.provider) return;
      seen.set(detail.info.rdns, detail);
      publish();
    };
    /* A wallet browser that injects window.ethereum without announcing it (Rabby on iPhone): name it directly. */
    const readInjected = () => {
      const injected = (window as unknown as { ethereum?: Eip1193 }).ethereum;
      if (!injected) return;
      setLegacy(injected);
      const id = injectedWalletIdentity(injected);
      if (id && !seen.has(id.rdns)) {
        seen.set(id.rdns, { info: { uuid: `injected:${id.rdns}`, name: id.name, rdns: id.rdns, icon: monogramIcon(id.name) }, provider: injected });
        publish();
      }
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.addEventListener("ethereum#initialized", readInjected);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    readInjected();
    // A wallet browser can inject after the page script has run; look again for a few seconds.
    let tries = 0;
    const poll = window.setInterval(() => {
      tries += 1;
      readInjected();
      window.dispatchEvent(new Event("eip6963:requestProvider"));
      if (tries >= 15) window.clearInterval(poll);
    }, 200);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      window.removeEventListener("ethereum#initialized", readInjected);
    };
  }, []);

  return { wallets, legacy };
}

/* ------------------------------------------------------------------- root */

type Phase =
  /** The wallet list. Nothing in flight. */
  | "picking"
  /** The account request is with the wallet. */
  | "connecting"
  /** The sign-in message is with the wallet. */
  | "signing"
  /** Connected, message ready, waiting for the holder to tap Sign in. */
  | "ready";

interface Job {
  provider: Eip1193;
  label: string;
  address: string;
  message: string;
}

/**
 * The one wallet tree. Rendered beside the app, in the browser only: it puts
 * the wallet button into every <WalletConnect /> slot and owns the one dialog.
 */
export function Web3Root() {
  const slots = useWalletSlots();
  const request = useWalletDialogRequest();
  const { user, ready, signOut } = useAuth();
  const queryClient = useQueryClient();
  const nonceFn = useServerFn(siweNonce);
  const signInFn = useServerFn(siweSignIn);
  const holdingsFn = useServerFn(myTemps);
  const navigate = useNavigate();
  const { wallets, legacy } = useDiscovery();

  useEffect(() => markWalletLoaded(), []);

  const signedInAs = ready ? walletOfUser(user) : null;

  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("picking");
  const [error, setError] = useState<string | null>(null);
  const [busyWith, setBusyWith] = useState<string | null>(null);
  const [busyRdns, setBusyRdns] = useState<string | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [slow, setSlow] = useState(false);
  const [connected, setConnected] = useState<string | null>(null);
  useEffect(() => {
    setWalletIdentity(connected);
    return () => setWalletIdentity(null);
  }, [connected]);
  const [active, setActive] = useState<Eip1193 | null>(null);
  const [chooseAgain, setChooseAgain] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const next = useRef<string | null>(null);
  const intent = useRef<{ intent: WalletIntent | null; profile: SignupProfile | null }>({ intent: null, profile: null });

  const [here, setHere] = useState("");
  const [handheld, setHandheld] = useState(false);
  /** A saved Home Screen app: its own storage, so the session must be made here, not in a wallet's browser. */
  const [standalone, setStandalone] = useState(false);
  useEffect(() => {
    setStandalone(isStandaloneDisplay({ matchMedia: window.matchMedia?.bind(window), navigator: navigator as { standalone?: boolean } }));
  }, []);
  /** Opened by a wallet app with `?connect=injected`: sign in with the injected wallet without a tap. */
  const [autoPending, setAutoPending] = useState(false);
  /** Each connect attempt has a number; a stale attempt's answer is ignored. */
  const attempt = useRef(0);
  useEffect(() => {
    // The wallet app is asked to open the front page with a marker, then come back to where the holder was.
    setHere(injectedHandoffUrl(window.location.origin, next.current ?? `${window.location.pathname}${window.location.search}`));
    const ua = navigator.userAgent;
    setHandheld(
      /android|iphone|ipod/i.test(ua) ||
        (/ipad|macintosh/i.test(ua) && navigator.maxTouchPoints > 1),
    );
  }, [open]);

  const openDialog = useCallback((target: string | null, req?: { intent: WalletIntent | null; profile: SignupProfile | null }) => {
    next.current = target;
    intent.current = req ?? { intent: null, profile: null };
    setWalletFlow({ status: "idle", code: null, message: null });
    setError(null);
    setOpen(true);
  }, []);

  /* Asked for from elsewhere on the page. */
  const answered = useRef(0);
  useEffect(() => {
    if (!request || request.seq === answered.current) return;
    answered.current = request.seq;
    openDialog(request.next, { intent: request.intent, profile: request.profile });
  }, [request, openDialog]);

  /*
   * Sent here by a page that needs a wallet: `/?connect=1&next=/hire`.
   * Or opened inside a wallet app by "Open in <wallet>": `/?connect=injected&return=/hire`.
   */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const mode = params.get("connect");
    if (mode !== "1" && mode !== "injected") return;
    const raw = safeNext(params.get(mode === "injected" ? "return" : "next"));
    const target = raw === "/" ? null : raw;
    params.delete("connect");
    params.delete("next");
    params.delete("return");
    if (mode === "injected") setAutoPending(true);
    const rest = params.toString();
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`,
    );
    openDialog(target);
  }, [openDialog]);

  /* An old email-and-password session: the wallet is the only login now. */
  useEffect(() => {
    if (ready && user && !walletOfUser(user)) {
      void signOut().then(() => queryClient.clear());
    }
  }, [ready, user, signOut, queryClient]);

  /* Already signed in, and a page asks for the dialog: go where it wanted. */
  useEffect(() => {
    if (!open || !signedInAs || phase !== "picking") return;
    setOpen(false);
    if (next.current) {
      const target = next.current;
      next.current = null;
      window.location.assign(target);
    }
  }, [open, signedInAs, phase]);

  /* Track the wallet's account, so a switch in the wallet shows here. */
  useEffect(() => {
    const provider = active ?? legacy;
    if (!provider?.on) return;
    const onAccounts = (...args: never[]) => {
      const accounts = args[0] as unknown as string[] | undefined;
      setConnected(accounts?.[0]?.toLowerCase() ?? null);
    };
    provider.on("accountsChanged", onAccounts);
    return () => provider.removeListener?.("accountsChanged", onAccounts);
  }, [active, legacy]);

  /* Reconnect quietly on reload when the wallet already trusts this site. */
  useEffect(() => {
    if (!signedInAs || active) return;
    const last = readLastWallet();
    const provider =
      wallets.find((entry) => entry.info.rdns === last)?.provider ?? wallets[0]?.provider ?? legacy;
    if (!provider) return;
    let cancelled = false;
    void (async () => {
      try {
        const accounts = (await provider.request({ method: "eth_accounts" })) as string[];
        if (cancelled) return;
        setActive(provider);
        setConnected(accounts?.[0]?.toLowerCase() ?? null);
      } catch {
        /* a wallet that refuses to answer is the same as no wallet */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signedInAs, active, wallets, legacy]);

  /* Only a wallet gets timed; a holder may take as long as they like. */
  useEffect(() => {
    setSlow(false);
    if (phase !== "connecting" && phase !== "signing") return;
    const timer = window.setTimeout(() => setSlow(true), WALLET_SLOW_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  const reset = useCallback(() => {
    setPhase("picking");
    setBusyWith(null);
    setBusyRdns(null);
  }, []);

  const report = useCallback(
    (thrown: unknown, label: string) => {
      const err = thrown as { code?: number; message?: string };
      const raw = thrown instanceof WalletSilent ? `${label} never answered.` : err.message || "";
      setWalletFlow({ status: "error", code: flowCodeOf(raw, err.code), message: flowText(raw) || `Could not complete sign-in with ${label}.` });
      setError(walletErrorText(thrown, label));
      reset();
    },
    [reset],
  );

  /** The signature, checked by the server, exchanged for a session. */
  const sign = useCallback(
    async (current: Job) => {
      const mine = attempt.current;
      const stale = () => mine !== attempt.current;
      setError(null);
      setBusyWith(current.label);
      setPhase("signing");
      setWalletFlow({ status: "signing", code: null, message: null });
      try {
        const signature = await ask<string>(current.provider, "personal_sign", [
          hexMessage(current.message),
          current.address,
        ]);
        if (stale()) return;
        setWalletFlow({ status: "verifying", code: null, message: null });
        const { tokenHash } = await signInFn({
          data: {
            message: current.message,
            signature,
            ...(intent.current.intent ? { intent: intent.current.intent } : {}),
            ...(intent.current.profile ? { profile: intent.current.profile } : {}),
          },
        });
        const { error: otp } = await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type: "magiclink",
        });
        if (otp) throw new Error(otp.message);
        writePending(null);
        setWalletFlow({ status: "signed_in", code: null, message: null });

        setJob(null);
        setOpen(false);
        reset();
        await queryClient.invalidateQueries();
        // A fresh read of the contract for the wallet that just signed in.
        void holdingsFn({ data: { refresh: true } })
          .then((held) => queryClient.setQueryData(["held-temps"], held))
          .catch(() => undefined);

        const target = next.current;
        next.current = null;
        if (target) window.location.assign(target);
        else if (window.location.pathname === "/") void navigate({ to: "/hire" });
      } catch (thrown) {
        if (stale()) return;
        if (thrown instanceof WalletSilent || (thrown as { code?: number }).code === 4001) {
          // Keep the message: the retry is one tap, inside a real gesture.
          report(thrown, current.label);
          setPhase("ready");
          setBusyWith(current.label);
          return;
        }
        report(thrown, current.label);
      }
    },
    [signInFn, holdingsFn, queryClient, navigate, reset, report],
  );

  const connectWith = useCallback(
    async (provider: Eip1193, label: string, rdns?: string) => {
      const mine = ++attempt.current;
      const stale = () => mine !== attempt.current;
      setHandoff(null);
      setError(null);
      setBusyWith(label);
      setBusyRdns(rdns ?? null);
      setPhase("connecting");
      setWalletFlow({ status: "connecting", code: null, message: null });
      setActive(provider);
      try {
        const address = await chooseAccount(provider, chooseAgain);
        if (stale()) return;
        if (!address) {
          setError(`${label} returned no account. It may be locked. Unlock it and try again.`);
          reset();
          return;
        }
        setChooseAgain(false);
        setConnected(address.toLowerCase());
        writeLastWallet(rdns ?? null);

        const [nonce, chainId] = await Promise.all([nonceFn(), signInChain(provider)]);
        if (stale()) return;
        const message = createSiweMessage({
          domain: window.location.host,
          uri: window.location.origin,
          address: address as `0x${string}`,
          chainId,
          nonce,
          statement: SIGN_IN_STATEMENT,
          version: "1",
          issuedAt: new Date(),
          expirationTime: new Date(Date.now() + 10 * 60 * 1000),
        });
        const current = { provider, label, address, message };
        setJob(current);
        // Straight on to the signature. If the wallet drops a request made
        // outside a tap (some phones do), "Sign in" is the one-tap retry.
        await sign(current);
      } catch (thrown) {
        if (stale()) return;
        report(thrown, label);
      }
    },
    [chooseAgain, nonceFn, sign, reset, report],
  );

  /**
   * Our session and the wallet's grant, both, or the next connect is not real.
   * Resolves once the session is gone; `revoking` is the wallet housekeeping,
   * which sign-out does not wait for and switching does.
   */
  const forgetEverything = useCallback(async (): Promise<{ revoking: Promise<unknown> }> => {
    const providers = new Set<Eip1193>(wallets.map((entry) => entry.provider));
    if (legacy) providers.add(legacy);
    const revoking = Promise.all([...providers].map(forget));
    await signOut();
    queryClient.clear();
    writeLastWallet(null);
    setConnected(null);
    setActive(null);
    setJob(null);
    setError(null);
    reset();
    return { revoking };
  }, [wallets, legacy, signOut, queryClient, reset]);

  const disconnect = useCallback(async () => {
    setSigningOut(true);
    try {
      await forgetEverything();
      // A full load: no signed-in state survives in memory behind the session.
      window.location.assign("/");
    } catch {
      setSigningOut(false);
      setError("Sign out could not be confirmed. Reload the page and try again.");
    }
  }, [forgetEverything]);

  const switchWallet = useCallback(async () => {
    await (await forgetEverything()).revoking;
    setChooseAgain(true);
    openDialog(null);
  }, [forgetEverything, openDialog]);

  /** The wallet moved to another account: sign that one in. */
  const signInAgain = useCallback(async () => {
    await signOut();
    queryClient.clear();
    setJob(null);
    reset();
    openDialog(null);
  }, [signOut, queryClient, reset, openDialog]);

  const [askConfirm, confirmNode] = useConfirm();
  const countsFn = useServerFn(readOpenTradeCounts);
  /** Every sign-out the holder starts asks first, with their open trades read server-side. */
  const confirmSignOut = useCallback(async (): Promise<boolean> => {
    let counts: OpenTradeCounts | null = null;
    try {
      counts = await countsFn({ data: undefined });
    } catch {
      counts = null;
    }
    return askConfirm({
      title: "Sign out",
      lines: signOutLines(signedInAs, counts),
      confirmLabel: "Sign out",
      cancelLabel: "Go back",
    });
  }, [countsFn, askConfirm, signedInAs]);
  const afterConfirm = useCallback(
    (action: () => Promise<unknown>) => {
      void (async () => {
        if (await confirmSignOut()) await action();
      })();
    },
    [confirmSignOut],
  );

  /*
   * WalletConnect pairing: the wallet app approves and signs, and the answer
   * comes back over the relay to this page. The saved Home Screen app uses it
   * so the session lands in its own storage.
   */
  const pairingFn = useServerFn(reownPairing);
  const [pairingCfg, setPairingCfg] = useState<{ projectId: string | null; links: PairingLinks } | null>(null);
  const [hasPending, setHasPending] = useState(false);
  useEffect(() => setHasPending(readPending() !== null), []);
  useEffect(() => {
    if (pairingCfg) return;
    if (!((open && (handheld || standalone)) || hasPending)) return;
    void pairingFn()
      .then((cfg) => setPairingCfg(cfg.projectId ? { projectId: cfg.projectId, links: { "io.rabby": RABBY_WC_LINKS, ...cfg.links } } : cfg))
      .catch(() => setPairingCfg({ projectId: null, links: {} }));
  }, [open, handheld, standalone, hasPending, pairingCfg, pairingFn]);
  const pairing = pairingCfg?.projectId ? pairingCfg.links : null;

  type WcProvider = Awaited<ReturnType<(typeof import("@walletconnect/ethereum-provider"))["EthereumProvider"]["init"]>>;
  const wcRef = useRef<{ wc: WcProvider; bridged: Eip1193; rdns: string; label: string; uri: string | null } | null>(null);
  const wcInit = useRef<Promise<NonNullable<typeof wcRef.current>> | null>(null);
  /** A pairing started on this page is running: a return to the page only nudges it. */
  const pairingLive = useRef(false);
  /** The pairing link last handed to the wallet, for "Open Rabby again". */
  const [pairUri, setPairUri] = useState<string | null>(null);
  /** What the wallet approved over WalletConnect, in plain words, for the sheet. */
  const [wcApproved, setWcApproved] = useState<string | null>(null);

  /** One WalletConnect provider per page; it restores a stored session after iOS reloads the app. */
  const ensureWc = useCallback(
    async (rdns: string, label: string) => {
      const links = pairing?.[rdns];
      const projectId = pairingCfg?.projectId;
      if (!links || !projectId) throw new Error(`WalletConnect pairing for ${label} is not available on this site right now.`);
      if (wcRef.current && wcRef.current.rdns === rdns) return wcRef.current;
      if (wcInit.current) return wcInit.current;
      const build = async () => {
      const { EthereumProvider } = await import("@walletconnect/ethereum-provider");
      const SITE_URL = "https://tempagency.wtf";
      const wc = await EthereumProvider.init({
        projectId,
        chains: [1],
        optionalChains: [4663],
        showQrModal: false,
        // No redirect link: iOS has no address that reopens a saved Home Screen
        // app, and an https link would land in Safari instead. The holder
        // switches back, and the page finishes on its own.
        metadata: {
          name: "TEMP Agency",
          description: "Sign in with your wallet. No transaction is ever sent.",
          url: SITE_URL,
          icons: [`${SITE_URL}/icon-192.png`, `${SITE_URL}/icon-512.png`],
        },
      });
      const holder = { wc, rdns, label, uri: null as string | null, bridged: null as unknown as Eip1193 };
      wc.on("display_uri", (uri: string) => {
        const href = walletConnectLinkFor(links, uri);
        holder.uri = href;
        setPairUri(href);
        if (href) openWalletApp(href);
      });
      /*
       * Every request goes on a chain the wallet approved an account on.
       * EthereumProvider alone sends everything on eip155:1, and WalletConnect
       * refuses ("Missing or invalid. request() chainId: eip155:1") when the
       * wallet approved no mainnet account. See src/domain/wc-session.ts.
       */
      const sessionChain = (): { chain: number; ns: SessionNamespaces } => {
        const ns = (wc.session?.namespaces ?? null) as SessionNamespaces | null;
        if (!ns) throw new Error(`${label} has no WalletConnect session with this site yet. Start over to connect again.`);
        const approved = approvedEip155Chains(ns);
        const chain = pickSignInChain(approved);
        const seen = `${label} approved ${describeApproved(ns)} (chains listed: ${listedEip155Chains(ns).join(", ") || "none"})`;
        console.info(`[wallet] WalletConnect session: ${seen}; signing on ${chain === null ? "nothing" : `eip155:${chain}`}`);
        setWcApproved(chain === null ? `${seen}.` : `${seen}. Signing on eip155:${chain}.`);
        if (chain === null) {
          throw new Error(`${label} approved the connection without any Ethereum account (${describeApproved(ns)}), so there is nothing to sign with. In ${walletShort(label)}, disconnect TEMP Agency, then start over.`);
        }
        return { chain, ns };
      };
      // Signature requests travel over the relay; bring the wallet forward for them.
      holder.bridged = {
        timeoutMs: PAIR_TIMEOUT_MS,
        request: async (args) => {
          const { chain, ns } = sessionChain();
          switch (args.method) {
            case "eth_requestAccounts":
            case "eth_accounts":
              return accountsOnChain(ns, chain);
            case "eth_chainId":
              return `0x${chain.toString(16)}`;
            case "personal_sign": {
              if (!sessionAllowsMethod(ns, "personal_sign")) {
                throw new Error(`${label} approved the connection but not message signing (personal_sign), so it cannot sign in. In ${walletShort(label)}, disconnect TEMP Agency, then start over.`);
              }
              const front = walletForegroundLink(links);
              if (front) window.setTimeout(() => openWalletApp(front), 400);
              return wc.signer.request(args as never, `eip155:${chain}`);
            }
            default:
              // Sign-in uses nothing else; never send a request on a chain the session lacks.
              throw new Error(`${args.method} is not used for sign-in.`);
          }
        },
        on: (event, handler) => wc.on(event as never, handler as never),
        removeListener: (event, handler) => wc.removeListener(event as never, handler as never),
      };
      wcRef.current = holder;
      return holder;
      };
      wcInit.current = build().finally(() => {
        wcInit.current = null;
      });
      return wcInit.current;
    },
    [pairing, pairingCfg],
  );

  const pairWith = useCallback(
    async (rdns: string, label: string) => {
      setHandoff(null);
      setError(null);
      setBusyWith(label);
      setBusyRdns(rdns);
      setPhase("connecting");
      setWalletFlow({ status: "connecting", code: null, message: null });
      writePending({ rdns, label, next: next.current, at: Date.now() });
      pairingLive.current = true;
      setHasPending(true);
      try {
        const holder = await ensureWc(rdns, label);
        if (!holder.wc.session) {
          await new Promise<void>((resolve, reject) => {
            const timer = window.setTimeout(() => reject(new WalletSilent("The WalletConnect pairing")), PAIR_TIMEOUT_MS);
            holder.wc.connect().then(
              () => {
                window.clearTimeout(timer);
                resolve();
              },
              (e: unknown) => {
                window.clearTimeout(timer);
                reject(e);
              },
            );
          });
        }
        await connectWith(holder.bridged, label, rdns);
      } catch (thrown) {
        writePending(null);
        setHasPending(false);
        report(thrown, label);
      } finally {
        pairingLive.current = false;
      }
    },
    [ensureWc, connectWith, report],
  );

  /*
   * Back from the wallet app. If the page survived, its pending request is
   * still waiting: reconnect the relay so the answer arrives now. If iOS
   * reloaded the app, rebuild from the stored session and ask for the
   * signature again.
   */
  const resuming = useRef(false);
  const resumePairing = useCallback(async () => {
    const pending = readPending();
    if (!pending || signedInAs) return;
    const holder = wcRef.current;
    if (pairingLive.current || holder) {
      try {
        await holder?.wc.signer.client.core.relayer.restartTransport();
      } catch {
        /* the SDK reconnects by itself as well */
      }
      return;
    }
    if (resuming.current || !pairing) return;
    resuming.current = true;
    try {
      if (!open) openDialog(pending.next);
      else next.current = pending.next;
      setBusyWith(pending.label);
      setBusyRdns(pending.rdns);
      setPhase("connecting");
      const rebuilt = await ensureWc(pending.rdns, pending.label);
      if (!rebuilt.wc.session) {
        writePending(null);
        setHasPending(false);
        reset();
        setError(`The pairing with ${walletShort(pending.label)} did not finish before this app was closed. Tap "Approve in ${walletShort(pending.label)}, then come back here" to start again.`);
        return;
      }
      await connectWith(rebuilt.bridged, pending.label, pending.rdns);
    } catch (thrown) {
      writePending(null);
      setHasPending(false);
      report(thrown, pending.label);
    } finally {
      resuming.current = false;
    }
  }, [signedInAs, pairing, open, openDialog, ensureWc, connectWith, reset, report]);

  useEffect(() => {
    if (!hasPending || !pairing) return;
    void resumePairing();
    const onVisible = () => {
      if (document.visibilityState === "visible") void resumePairing();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onVisible);
    };
  }, [hasPending, pairing, resumePairing]);

  /** The wallet in this browser that the one primary button uses. */
  const primaryInjected = useMemo<{ provider: Eip1193; label: string; rdns?: string } | null>(() => {
    const pick = wallets.find((entry) => legacy !== null && entry.provider === legacy) ?? wallets[0];
    if (pick) return { provider: pick.provider, label: pick.info.name, rdns: pick.info.rdns };
    return legacy ? { provider: legacy, label: "this browser's wallet" } : null;
  }, [wallets, legacy]);

  /* Opened with `?connect=injected` inside a wallet app: ask for the account without waiting for a tap. */
  useEffect(() => {
    if (!autoPending || !open || signedInAs || phase !== "picking") return;
    if (primaryInjected) {
      setAutoPending(false);
      setAutoTried(true);
      void connectWith(primaryInjected.provider, primaryInjected.label, primaryInjected.rdns);
      return;
    }
    const timer = window.setTimeout(() => {
      setAutoPending(false);
      setAutoMissing(true);
    }, 3_200);
    return () => window.clearTimeout(timer);
  }, [autoPending, open, signedInAs, phase, primaryInjected, connectWith]);

  /* A prompt raised without a tap may never show: after a moment, offer the large tap button too. */
  const [tapPrompt, setTapPrompt] = useState(false);
  useEffect(() => {
    setTapPrompt(false);
    if (!autoTried || phase !== "connecting") return;
    const timer = window.setTimeout(() => setTapPrompt(true), AUTO_TAP_MS);
    return () => window.clearTimeout(timer);
  }, [autoTried, phase]);

  /* Safari after "Open in <wallet>": stop claiming to wait after 60 seconds. */
  const [handoffExpired, setHandoffExpired] = useState(false);
  useEffect(() => {
    setHandoffExpired(false);
    if (!handoff) return;
    const timer = window.setTimeout(() => setHandoffExpired(true), Math.max(0, handoff.at + WALLET_TIMEOUT_MS - Date.now()));
    return () => window.clearTimeout(timer);
  }, [handoff]);

  const startHandoff = useCallback((rdns: string, label: string, href: string) => {
    setError(null);
    setHandoff({ rdns, label, href, at: Date.now() });
  }, []);

  const mismatch = signedInAs !== null && connected !== null && connected !== signedInAs;

  const button = (
    <WalletButton
      signedInAs={ready ? signedInAs : undefined}
      mismatch={mismatch}
      connected={connected}
      signingOut={signingOut}
      onConnect={() => openDialog(null)}
      onSignOut={() => afterConfirm(disconnect)}
      onSwitch={() => afterConfirm(switchWallet)}
      onSignInAgain={() => afterConfirm(signInAgain)}
    />
  );

  return (
    <>
      {slots.map((slot) => createPortal(button, slot.el, String(slot.id)))}
      {confirmNode}
      {open && !signedInAs && (
        <Overlay onClose={() => setOpen(false)}>
          <Dialog
            phase={phase}
            error={error}
            busyWith={busyWith}
            busyRdns={busyRdns}
            job={job}
            slow={slow}
            handheld={handheld}
            here={here}
            chooseAgain={chooseAgain}
            wallets={wallets}
            legacy={legacy}
            onClose={() => setOpen(false)}
            onConnect={(provider, label, rdns) => void connectWith(provider, label, rdns)}
            pairing={pairing}
            onPair={(rdns, label) => void pairWith(rdns, label)}
            onSign={() => {
              if (!job) return;
              attempt.current += 1;
              void sign(job);
            }}
            onStartOver={() => {
              attempt.current += 1;
              setJob(null);
              setHandoff(null);
              writePending(null);
              setHasPending(false);
              reset();
            }}
            standalone={standalone}
            pairUri={pairUri}
            injectedMode={!(wallets.length === 0 && legacy === null) && (handheld || viaMarker)}
            primaryInjected={primaryInjected}
            autoTried={autoTried}
            autoMissing={autoMissing}
            tapPrompt={tapPrompt}
            onPrimary={() => primaryInjected && void connectWith(primaryInjected.provider, primaryInjected.label, primaryInjected.rdns)}
            handoff={handoff}
            handoffExpired={handoffExpired}
            onHandoff={startHandoff}
            onRetryHandoff={() => handoff && startHandoff(handoff.rdns, handoff.label, handoff.href)}
          />
        </Overlay>
      )}
    </>
  );
}

/* ----------------------------------------------------------------- button */

const BUTTON = "stencil border-2 border-line px-2 py-2 text-[10px] hard-sm sm:px-3 sm:text-xs";

function WalletButton({
  signedInAs,
  mismatch,
  connected,
  signingOut,
  onConnect,
  onSignOut,
  onSwitch,
  onSignInAgain,
}: {
  /** undefined while the session is still being read. */
  signedInAs: string | null | undefined;
  mismatch: boolean;
  connected: string | null;
  signingOut: boolean;
  onConnect: () => void;
  onSignOut: () => void;
  onSwitch: () => void;
  onSignInAgain: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const chip = useRef<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState({ top: 0, right: 8 });

  const positionMenu = useCallback(() => {
    const rect = chip.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(288, window.innerWidth - 16);
    setPosition({
      top: rect.bottom + 8,
      right: Math.max(8, Math.min(window.innerWidth - rect.right, window.innerWidth - width - 8)),
    });
  }, []);

  const closeMenu = useCallback(() => {
    setMenu(false);
    chip.current?.focus();
  }, []);

  useEffect(() => {
    if (!menu) return;
    positionMenu();
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!box.current?.contains(target) && !panel.current?.contains(target)) closeMenu();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", positionMenu);
    window.addEventListener("scroll", positionMenu, true);
    window.addEventListener("orientationchange", positionMenu);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", positionMenu);
      window.removeEventListener("scroll", positionMenu, true);
      window.removeEventListener("orientationchange", positionMenu);
    };
  }, [menu, closeMenu, positionMenu]);

  if (signedInAs === undefined) {
    return (
      <button type="button" disabled className={cn(BUTTON, "bg-lime opacity-70")}>
        Connect wallet
      </button>
    );
  }

  if (signedInAs === null) {
    return (
      <button type="button" onClick={onConnect} className={cn(BUTTON, "bg-lime")}>
        Connect wallet
      </button>
    );
  }

  return (
    <div ref={box} className="relative">
      <button
        ref={chip}
        type="button"
        onClick={() => {
          if (menu) closeMenu();
          else {
            positionMenu();
            setMenu(true);
          }
        }}
        aria-expanded={menu}
        title={signedInAs}
        className={cn(BUTTON, "flex items-center gap-2 bg-paper", mismatch && "border-tie text-tie")}
      >
        <span
          aria-hidden
          className={cn("inline-block h-2 w-2 border border-line", mismatch ? "bg-tie" : "bg-on")}
        />
        {short(signedInAs)}
      </button>

      {menu && createPortal(
        <div
          ref={panel}
          role="dialog"
          aria-label="Wallet"
          className="panel fixed z-[100] w-[min(18rem,calc(100vw-1rem))] overflow-y-auto p-4"
          style={{ top: position.top, right: position.right, maxHeight: `calc(100dvh - ${position.top}px - 8px)` }}
        >
          <p className="stencil text-ink-muted">Signed in</p>
          <p className="mt-1 break-all font-mono text-xs font-semibold">{signedInAs}</p>
          <p className="mt-3 border-l-2 border-on pl-2.5 text-xs leading-snug text-ink-muted">
            Signature verified. You control this address, and the TEMPs on your roster are read
            from the collection contract.
          </p>

          {mismatch && (
            <p className="mt-3 border-l-2 border-tie pl-2.5 text-xs leading-snug text-tie">
              Your wallet has switched to {connected ? short(connected) : "another account"}. Sign
              in again to act as that address.
            </p>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            {mismatch && (
              <button
                type="button"
                disabled={signingOut}
                onClick={() => {
                  closeMenu();
                  onSignInAgain();
                }}
                className={cn(BUTTON, "bg-lime")}
              >
                Sign in again
              </button>
            )}
            <button
              type="button"
              disabled={signingOut}
              onClick={() => {
                closeMenu();
                onSwitch();
              }}
              className={cn(BUTTON, "bg-paper")}
            >
              Switch wallet
            </button>
            <button
              type="button"
              disabled={signingOut}
              onClick={() => {
                closeMenu();
                onSignOut();
              }}
              className={cn(BUTTON, "bg-paper")}
            >
              {signingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

/* ----------------------------------------------------------------- dialog */

/** Into document.body, so no ancestor's filter or transform can move it. */
function Overlay({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const body = document.body;
    const previous = body.style.overflow;
    body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      body.style.overflow = previous;
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/50 p-4"
      onClick={onClose}
    >
      {children}
    </div>,
    document.body,
  );
}

/** Three squares, not a spinner: the building is drawn with straight edges. */
function Waiting() {
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center gap-1">
      {[0, 1, 2].map((step) => (
        <span
          key={step}
          className="inline-block h-1.5 w-1.5 animate-pulse bg-lime"
          style={{ animationDelay: `${step * 160}ms` }}
        />
      ))}
    </span>
  );
}

function Monogram({ label, tint }: { label: string; tint: string }) {
  return (
    <span
      aria-hidden
      className="flex h-8 w-8 shrink-0 items-center justify-center border border-line-soft font-mono text-sm font-bold text-white"
      style={{ background: tint }}
    >
      {label}
    </span>
  );
}

const ROW =
  "flex w-full items-center gap-3 border-2 border-line-soft px-3 py-2.5 text-left transition-colors hover:border-line hover:bg-sunk disabled:opacity-50";
const SMALL = "stencil border-2 border-line px-3 py-1.5 text-[10px] hard-sm";
/** The one large action: at least 52px tall, full width. */
const BIG = "stencil block min-h-[52px] w-full border-2 border-line bg-lime px-4 py-3 text-sm hard-sm disabled:opacity-50";

function walletShort(name: string): string {
  return name.replace(/ Wallet$/, "");
}

function Dialog({
  phase,
  error,
  busyWith,
  busyRdns,
  job,
  slow,
  handheld,
  here,
  chooseAgain,
  wallets,
  legacy,
  onClose,
  onConnect,
  onSign,
  onStartOver,
  pairing,
  onPair,
  injectedMode,
  primaryInjected,
  autoTried,
  autoMissing,
  tapPrompt,
  onPrimary,
  handoff,
  handoffExpired,
  onHandoff,
  onRetryHandoff,
  standalone,
  pairUri,
}: {
  /** Running as a saved Home Screen app: the session must be made here, so pairing comes first. */
  standalone: boolean;
  pairUri: string | null;
  pairing: PairingLinks | null;
  onPair: (rdns: string, label: string) => void;
  /** A wallet is injected in this browser (a wallet app's own browser): one primary button, no app links. */
  injectedMode: boolean;
  primaryInjected: { provider: Eip1193; label: string; rdns?: string } | null;
  autoTried: boolean;
  autoMissing: boolean;
  tapPrompt: boolean;
  onPrimary: () => void;
  handoff: Handoff | null;
  handoffExpired: boolean;
  onHandoff: (rdns: string, label: string, href: string) => void;
  onRetryHandoff: () => void;
  phase: Phase;
  error: string | null;
  busyWith: string | null;
  busyRdns: string | null;
  job: Job | null;
  slow: boolean;
  handheld: boolean;
  here: string;
  chooseAgain: boolean;
  wallets: Discovered[];
  legacy: Eip1193 | null;
  onClose: () => void;
  onConnect: (provider: Eip1193, label: string, rdns?: string) => void;
  onSign: () => void;
  onStartOver: () => void;
}) {
  const known = useMemo(() => new Set(wallets.map((entry) => entry.info.rdns)), [wallets]);
  // In the saved app Rabby has its own block above the list.
  const missing = RECOMMENDED.filter((entry) => !known.has(entry.rdns) && !(standalone && entry.rdns === "io.rabby"));
  const busyLinks = busyRdns !== null && pairing !== null ? pairing[busyRdns] : undefined;
  const pairedBusy = standalone && busyLinks !== undefined && !known.has(busyRdns ?? "");
  const foreground = busyLinks ? walletForegroundLink(busyLinks) : null;
  const rabbyOpen = openLinkFor("io.rabby", here);
  const rabbyPaired = pairing !== null && pairing["io.rabby"] !== undefined;
  const nothingInstalled = wallets.length === 0 && legacy === null;

  // A way into the wallet being waited on, unless it is already in this browser.
  const outsideLink =
    busyRdns !== null && known.has(busyRdns)
      ? null
      : walletBrowserLink(busyRdns ?? "io.metamask", here);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="wallet-title"
      onClick={(event) => event.stopPropagation()}
      className="panel hard relative z-[101] flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b-2 border-line bg-lime px-5 py-4 text-[#222834]">
        <div className="min-w-0">
          <p className="stencil opacity-70">Staff entrance</p>
          <h2 id="wallet-title" className="mt-0.5 font-display text-xl font-extrabold uppercase">
            Connect a wallet
          </h2>
          <p className="mt-1 font-mono text-[11px]">
            New here?{" "}
            <a href="/signup" onClick={onClose} className="underline decoration-2 underline-offset-2">
              Create an account
            </a>{" "}
            ·{" "}
            <a href="/signin" onClick={onClose} className="underline decoration-2 underline-offset-2">
              Sign-in page
            </a>
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="flex h-9 w-9 shrink-0 items-center justify-center border-2 border-[#222834] text-lg leading-none hover:bg-white/40"
        >
          ×
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {phase !== "picking" && (
          <div className="border-b-2 border-line-soft bg-sunk px-5 py-4">
            <p className="stencil text-ink-muted">
              {phase === "connecting" ? "Step 1 of 2" : "Step 2 of 2"}
            </p>

            {(phase === "connecting" || phase === "signing") && (
              <>
                <p className="mt-1 flex items-center gap-2 text-sm font-semibold">
                  <Waiting />
                  {phase === "connecting"
                    ? `Waiting for ${busyWith} to connect…`
                    : `Waiting for ${busyWith} to sign…`}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                  {phase === "connecting"
                    ? "Approve the connection request. Nothing is signed at this step."
                    : "Your wallet is asking you to sign in. It is plain text, not a transaction."}
                </p>
                {pairedBusy && busyWith !== null && (
                  <div className="mt-3 border-2 border-line bg-paper p-3">
                    <p className="text-xs font-semibold leading-relaxed">
                      {phase === "connecting"
                        ? `Approve in ${walletShort(busyWith)}, then switch back to this app.`
                        : `Sign in ${walletShort(busyWith)}, then switch back to this app.`}{" "}
                      It finishes the sign-in by itself, and you stay signed in here.
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                      {walletShort(busyWith)} cannot reopen a saved Home Screen app by itself: swipe back, or use the app switcher.
                    </p>
                    {(phase === "connecting" ? pairUri : foreground) !== null && (
                      <a href={(phase === "connecting" ? pairUri : foreground) ?? undefined} className={cn(SMALL, "mt-2 inline-flex min-h-11 items-center bg-paper")}>
                        Open {walletShort(busyWith)} again
                      </a>
                    )}
                  </div>
                )}
                {phase === "connecting" && tapPrompt && primaryInjected !== null && (
                  <button type="button" onClick={onPrimary} className={cn(BIG, "mt-3")}>
                    Tap to sign in with {walletShort(primaryInjected.label)}
                  </button>
                )}
              </>
            )}

            {phase === "ready" && job !== null && (
              <>
                <p className="mt-1 text-sm font-semibold">Connected as {short(job.address)}</p>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                  One signature proves the address is yours. It is plain text, not a transaction:
                  it costs nothing and grants no permission to move funds or assets.
                </p>
                <button type="button" onClick={onSign} className={cn(BIG, "mt-3")}>
                  Tap to sign in with {walletShort(job.label)}
                </button>
              </>
            )}

            {slow && (
              <div className="mt-3 border-t-2 border-line-soft pt-3">
                <p className="text-xs leading-relaxed text-ink-muted">
                  No answer from {busyWith} yet. Check it for a pending request, or ask again.
                  {handheld && !pairedBusy && outsideLink !== null
                    ? ` ${busyWith} is not in this browser, so it may need to open the agency itself.`
                    : ""}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {phase === "signing" && job !== null && (
                    <button type="button" onClick={onSign} className={cn(SMALL, "bg-lime")}>
                      Ask again
                    </button>
                  )}
                  {handheld && !pairedBusy && outsideLink !== null && (
                    <a href={outsideLink} className={cn(SMALL, "bg-paper")}>
                      Open in {busyWith}
                    </a>
                  )}
                  <button type="button" onClick={onStartOver} className={cn(SMALL, "bg-paper")}>
                    Start over
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="border-b-2 border-line-soft px-5 py-3">
            <p role="alert" className="border-l-2 border-tie pl-2.5 text-xs leading-relaxed text-tie">
              {error}
            </p>
          </div>
        )}

        {chooseAgain && phase === "picking" && error === null && (
          <div className="border-b-2 border-line-soft px-5 py-3">
            <p className="border-l-2 border-on pl-2.5 text-xs leading-relaxed text-ink-muted">
              Signed out, and this site&rsquo;s access has been handed back to your wallet. Pick a
              wallet below and it will ask which account you want to use.
            </p>
          </div>
        )}

        {handoff !== null && phase === "picking" ? (
          <section className="px-5 py-5" aria-live="polite">
            <p className="stencil text-ink-muted">Signing in inside {walletShort(handoff.label)}</p>
            <p className="mt-2 text-sm font-semibold leading-relaxed">
              {walletShort(handoff.label)} opened TEMP Agency in its own browser. Finish signing in there. You can close this tab.
            </p>
            {standalone && (
              <p className="mt-2 border-l-2 border-tie pl-2.5 text-xs leading-relaxed text-tie">
                This saved app stays signed out: it keeps its own sign-in, apart from {walletShort(handoff.label)}&rsquo;s browser.
              </p>
            )}
            <p className="mt-2 text-xs leading-relaxed text-ink-muted">
              The sign-in happens in {walletShort(handoff.label)}&rsquo;s browser, so this tab does not change when it is done.
            </p>
            {handoffExpired && (
              <p role="alert" className="mt-3 border-l-2 border-tie pl-2.5 text-xs leading-relaxed text-tie">
                60 seconds and no sign-in reached this tab. If {walletShort(handoff.label)} did not open, or showed no TEMP Agency page, try again.
              </p>
            )}
            <div className="mt-4 flex flex-col gap-2">
              {handoffExpired && (
                <a href={handoff.href} onClick={onRetryHandoff} className={cn(BIG, "text-center")}>
                  Try again: open in {walletShort(handoff.label)}
                </a>
              )}
              {pairing !== null && pairing[handoff.rdns] !== undefined && (
                <button type="button" onClick={() => onPair(handoff.rdns, handoff.label)} className={cn(SMALL, "min-h-11 bg-paper")}>
                  Use WalletConnect instead
                </button>
              )}
              <button type="button" onClick={onStartOver} className={cn(SMALL, "min-h-11 bg-paper")}>
                Back to wallets
              </button>
            </div>
          </section>
        ) : injectedMode && primaryInjected !== null ? (
          <section className="px-5 py-5">
            <p className="stencil text-on">Wallet in this browser</p>
            {/* While a request is out, the step box above holds the one button. */}
            {phase === "picking" && (
              <button type="button" onClick={onPrimary} className={cn(BIG, "mt-3")}>
                {autoTried ? `Tap to sign in with ${walletShort(primaryInjected.label)}` : `Connect with ${walletShort(primaryInjected.label)} (this browser)`}
              </button>
            )}
            <p className="mt-2 text-xs leading-relaxed text-ink-muted">
              Connects to the wallet built into this browser, then asks for one sign-in signature. No WalletConnect, nothing to install.
            </p>
            {wallets.length > 1 && (
              <ul className="mt-4 space-y-1.5">
                {wallets
                  .filter((entry) => entry.provider !== primaryInjected.provider)
                  .map((entry) => (
                    <li key={entry.info.rdns}>
                      <button
                        type="button"
                        disabled={phase !== "picking"}
                        onClick={() => onConnect(entry.provider, entry.info.name, entry.info.rdns)}
                        className={cn(ROW, "min-h-11")}
                      >
                        <img src={entry.info.icon} alt="" width={32} height={32} className="h-8 w-8 shrink-0 border border-line-soft" />
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{entry.info.name}</span>
                        <span className="stencil shrink-0 text-ink-faint">Connect</span>
                      </button>
                    </li>
                  ))}
              </ul>
            )}
          </section>
        ) : standalone ? (
          <>
            <section className="border-b-2 border-line-soft px-5 py-5">
              <p className="stencil text-ink-muted">Saved Home Screen app</p>
              <button
                type="button"
                disabled={phase !== "picking" || !rabbyPaired}
                onClick={() => onPair("io.rabby", "Rabby Wallet")}
                className={cn(BIG, "mt-3")}
              >
                Approve in Rabby, then come back here
              </button>
              <p className="mt-2 text-xs leading-relaxed text-ink-muted">
                Rabby asks you to approve the connection, then to sign one message. After each, switch back to this app. It finishes the sign-in by itself, and you stay signed in here.
              </p>
              {!rabbyPaired && pairing === null && (
                <p role="alert" className="mt-2 border-l-2 border-tie pl-2.5 text-xs leading-relaxed text-tie">
                  Approving in Rabby needs WalletConnect, which is not available on this site right now.
                </p>
              )}
              {rabbyOpen?.kind === "deeplink" && (
                <div className="mt-4 border-t-2 border-line-soft pt-3">
                  <a
                    href={rabbyOpen.href}
                    onClick={() => onHandoff("io.rabby", "Rabby Wallet", rabbyOpen.href)}
                    className={cn(SMALL, "inline-flex min-h-11 items-center bg-paper")}
                  >
                    Open TEMP Agency inside Rabby&rsquo;s browser
                  </a>
                  <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                    You would be signed in inside Rabby&rsquo;s browser only. This saved app stays signed out.
                  </p>
                </div>
              )}
            </section>
            {missing.length > 0 && (
              <ul className="space-y-1.5 px-5 py-4">
                {missing.map((entry) => (
                  <RecommendedRow key={entry.rdns} entry={entry} here={here} handheld={handheld} paired={pairing !== null && pairing[entry.rdns] !== undefined} onPair={onPair} onHandoff={onHandoff} />
                ))}
              </ul>
            )}
          </>
        ) : (
          <>
            {autoMissing && (
              <div className="border-b-2 border-line-soft px-5 py-3">
                <p role="alert" className="border-l-2 border-tie pl-2.5 text-xs leading-relaxed text-tie">
                  This page was opened to sign in inside a wallet app, but no wallet was found in this browser.
                </p>
              </div>
            )}
        {nothingInstalled ? (
          <div className="px-5 py-5">
            <p className="text-sm leading-relaxed text-ink-muted">
              {handheld
                ? "No wallet can be reached from this browser. On a phone, wallets are apps rather than extensions, so the agency has to be opened inside one of them to sign in."
                : "No browser wallet detected. Every page of the agency is readable without one. You only need a wallet to sign in and put TEMPs to work."}
            </p>
          </div>
        ) : (
          <section className="px-5 pb-4 pt-4">
            <p className="stencil text-on">Installed</p>
            <ul className="mt-2.5 space-y-1.5">
              {wallets.map((entry) => (
                <li key={entry.info.rdns}>
                  <button
                    type="button"
                    disabled={phase !== "picking"}
                    onClick={() => onConnect(entry.provider, entry.info.name, entry.info.rdns)}
                    className={ROW}
                  >
                    {/* Supplied by the wallet as a data URI. No external request. */}
                    <img
                      src={entry.info.icon}
                      alt=""
                      width={32}
                      height={32}
                      className="h-8 w-8 shrink-0 border border-line-soft"
                    />
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                      {entry.info.name}
                    </span>
                    <span className="stencil shrink-0 text-ink-faint">
                      {busyWith === entry.info.name ? "…" : "Connect"}
                    </span>
                  </button>
                </li>
              ))}

              {wallets.length === 0 && legacy !== null && (
                <li>
                  <button
                    type="button"
                    disabled={phase !== "picking"}
                    onClick={() => onConnect(legacy, "your wallet")}
                    className={ROW}
                  >
                    <Monogram label="?" tint="#8bb45f" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold">Browser wallet</span>
                      <span className="block text-xs text-ink-muted">
                        Detected, but it did not announce a name
                      </span>
                    </span>
                    <span className="stencil shrink-0 text-ink-faint">Connect</span>
                  </button>
                </li>
              )}
            </ul>
          </section>
        )}

        {missing.length > 0 && (
          <section className="border-t-2 border-line-soft px-5 pb-4 pt-4">
            <p className="stencil text-ink-muted">{handheld ? "Open in your wallet app" : "Recommended"}</p>
            <ul className="mt-2.5 space-y-1.5">
              {missing.map((entry) => (
                <RecommendedRow key={entry.rdns} entry={entry} here={here} handheld={handheld} paired={pairing !== null && pairing[entry.rdns] !== undefined} onPair={onPair} onHandoff={onHandoff} />
              ))}
            </ul>
          </section>
        )}
          </>
        )}
      </div>

      <div className="shrink-0 border-t-2 border-line px-5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="stencil text-ink-muted">New to Ethereum wallets?</p>
          <a
            href="https://ethereum.org/en/wallets/"
            target="_blank"
            rel="noopener noreferrer"
            className="stencil underline"
          >
            Learn more ↗
          </a>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-ink-faint">
          TEMP Agency never asks for a seed phrase, a private key, or a token approval. If anything
          ever does, it is not us.
        </p>
      </div>
    </div>
  );
}
