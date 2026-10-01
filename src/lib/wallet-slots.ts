import { useSyncExternalStore } from "react";

/**
 * Where the wallet button goes. The wallet libraries (RainbowKit, wagmi,
 * WalletConnect) are loaded in the browser only, never on the server: every
 * <WalletConnect /> on a page registers its element here, and the one wallet
 * tree, once loaded, renders the real button into each of them.
 */

export interface WalletSlot {
  readonly id: number;
  readonly el: HTMLElement;
}

let slots: readonly WalletSlot[] = [];
let loaded = false;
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
