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

export interface DialogRequest {
  readonly seq: number;
  /** Where to go once signed in. A same-site path, or null for the default. */
  readonly next: string | null;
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

/** Open the connect dialog. `next` is where to land after signing in. */
export function requestWalletDialog(next?: string | null) {
  request = { seq: (request?.seq ?? 0) + 1, next: safeNext(next) };
  emit();
}

export function useWalletDialogRequest(): DialogRequest | null {
  return useSyncExternalStore(
    subscribe,
    () => request,
    () => null,
  );
}
