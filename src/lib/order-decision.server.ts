import { isTradingHalted } from "@/domain/kill-switch";
/** A durable holder lease spans risk reads and the send, not just one proposal. */
export interface DecisionLeaseStore {
  claim(token: string): Promise<boolean>;
  refresh(token: string): Promise<boolean>;
  release(token: string): Promise<void>;
}
export class EntryCheckRefused extends Error {}
export async function withOrderDecisionLease<T>(
  store: DecisionLeaseStore,
  busy: () => T,
  run: (assertLease: () => Promise<void>) => Promise<T>,
): Promise<T> {
  const token = crypto.randomUUID();
  if (!(await store.claim(token))) return busy();
  try {
    return await run(async () => {
      if (!(await store.refresh(token))) throw new EntryCheckRefused("Order decision lease expired. No order was sent.");
    });
  } finally {
    // Expiry recovers a failed release; release failure must never re-label an accepted order.
    await store.release(token).catch(() => undefined);
  }
}

/** Any failure before a send is a known refusal, never an ambiguous venue submission. */
export async function guardFinalEntryCheck(check: () => Promise<void>): Promise<void> {
  try { await check(); } catch (err) {
    if (err instanceof EntryCheckRefused || isTradingHalted(err)) throw err;
    throw new EntryCheckRefused("The final account check could not complete. No order was sent.");
  }
}
