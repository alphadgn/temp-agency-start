import { useSyncExternalStore } from "react";

/**
 * Where the wallet button goes. The wallet code is loaded in the browser only,
 * never on the server: every <WalletConnect /> on a page registers its element
 * here, and the one wallet tree, once loaded, renders the real button into
 * each of them.
 *
 * Anything on the page can also ask for the connect dialog to open, before or
 * after the wallet tree has loaded: the request is kept until it is answered.
 */

export interface WalletSlot {
  readonly id: number;
  readonly el: HTMLElement;
}

let slots: readonly WalletSlot[] = [];
let loaded = false;
let walletIdentity: string | null = null;
const listeners = new Set<() => void>();
let nextId = 1;

function emit() {
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function registerSlot(el: HTMLElement): () => void {
  const slot = { id: nextId++, el };
  slots = [...slots, slot];
  emit();
  return () => {
    slots = slots.filter((s) => s !== slot);
    emit();
  };
}

export function markWalletLoaded() {
  if (loaded) return;
  loaded = true;
  emit();
}

/** Signal from the wallet runtime when the connected address changes. */
export function setWalletIdentity(address: string | null) {
  if (walletIdentity === address) return;
  walletIdentity = address;
  emit();
}

export function useWalletIdentity(): string | null {
  return useSyncExternalStore(subscribe, () => walletIdentity, () => null);
}

const NO_SLOTS: readonly WalletSlot[] = [];

export function useWalletSlots(): readonly WalletSlot[] {
  return useSyncExternalStore(
    subscribe,
    () => slots,
    () => NO_SLOTS,
  );
}

export function useWalletLoaded(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => loaded,
    () => false,
  );
}

/* ------------------------------------------------------- dialog requests */

export type WalletIntent = "signin" | "signup";

export interface SignupProfile {
  readonly displayName?: string | undefined;
  readonly email?: string | undefined;
}

export interface DialogRequest {
  readonly seq: number;
  /** Where to go once signed in. A same-site path, or null for the default. */
  readonly next: string | null;
  /** From /signin or /signup: the server refuses the wrong case. Null = the old dialog (either). */
  readonly intent: WalletIntent | null;
  readonly profile: SignupProfile | null;
}

/* ------------------------------------------- what the sign-in flow is doing */

export type WalletFlowStatus = "idle" | "connecting" | "signing" | "verifying" | "signed_in" | "error";
export type WalletFlowCode = "not_linked" | "already_linked" | "rejected" | "wrong_network" | "other";

export interface WalletFlow {
  readonly status: WalletFlowStatus;
  readonly code: WalletFlowCode | null;
  readonly message: string | null;
}

let flow: WalletFlow = { status: "idle", code: null, message: null };

export function setWalletFlow(next: WalletFlow) {
  flow = next;
  emit();
}

const IDLE_FLOW: WalletFlow = { status: "idle", code: null, message: null };

export function useWalletFlow(): WalletFlow {
  return useSyncExternalStore(subscribe, () => flow, () => IDLE_FLOW);
}

/** Server refusals carry a stable prefix, so the page can offer the right link. */
export function flowCodeOf(message: string, code?: number): WalletFlowCode {
  if (code === 4001 || /cancelled|rejected|denied/i.test(message)) return "rejected";
  if (message.startsWith("WALLET_NOT_LINKED")) return "not_linked";
  if (message.startsWith("WALLET_ALREADY_LINKED") || /already linked/i.test(message)) return "already_linked";
  if (/chain|network/i.test(message)) return "wrong_network";
  return "other";
}

/** Strip the machine prefix before showing a server refusal. */
export function flowText(message: string): string {
  return message.replace(/^WALLET_(NOT|ALREADY)_LINKED:\s*/, "");
}

let request: DialogRequest | null = null;

/** Only same-site paths: never an absolute URL handed in from a query string. */
export function safeNext(value: string | null | undefined): string | null {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//")
    ? value
    : null;
}

/** The front page with the connect dialog open, then on to `next`. */
export function connectHref(next: string | null): string {
  const target = safeNext(next);
  return target ? `/?connect=1&next=${encodeURIComponent(target)}` : "/?connect=1";
}

/** The signed-in home: "My Agent's Performance" is the first thing on it. */
export const SIGNED_IN_HOME = "/";

/**
 * Where a holder lands once wallet sign-in completes: the page they were
 * deep-linked to (a same-site `next` / `return` path), otherwise the
 * signed-in home.
 */
export function landingAfterSignIn(target: string | null | undefined): string {
  return safeNext(target) ?? SIGNED_IN_HOME;
}

/** Open the connect dialog. `next` is where to land after signing in. */
export function requestWalletDialog(
  next?: string | null,
  opts?: { intent?: WalletIntent | undefined; profile?: SignupProfile | undefined },
) {
  request = {
    seq: (request?.seq ?? 0) + 1,
    next: safeNext(next),
    intent: opts?.intent ?? null,
    profile: opts?.profile ?? null,
  };
  emit();
}

export function useWalletDialogRequest(): DialogRequest | null {
  return useSyncExternalStore(
    subscribe,
    () => request,
    () => null,
  );
}
