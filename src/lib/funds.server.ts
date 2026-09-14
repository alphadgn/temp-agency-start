import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

/**
 * Real money, read from the venue that holds it. There is no practice book
 * here and no invented opening balance: if a balance cannot be read, it is
 * reported as unknown and the desk stands aside.
 */

type DB = SupabaseClient<Database>;

export type FundsVenue = "polymarket" | "kraken";

export interface VenueFunds {
  readonly venue: FundsVenue;
  /** Whether the holder has connected this venue at all. */
  readonly connected: boolean;
  /** Cash at the venue in dollars, or null when it could not be read. */
  readonly balanceUsd: number | null;
  /** Cash already promised to this holder's own open orders. */
  readonly committedUsd: number;
  /** balance minus committed, or null when the balance is unknown. */
  readonly availableUsd: number | null;
  /** Why the figure is missing, in the holder's words. Empty when it is not. */
  readonly reason: string;
}

/** States in which an order still has a claim on cash. */
const OPEN_STATES = ["pending", "approved", "placing", "placed", "resting"];

async function committedCents(supabase: DB, userId: string, venue: FundsVenue): Promise<number> {
  const { data } = await supabase
    .from("proposals")
    .select("state,limit_cents,size,filled_size")
    .eq("user_id", userId)
    .eq("venue", venue);
  let cents = 0;
  for (const p of data ?? []) {
    if (!OPEN_STATES.includes(p.state)) continue;
    const size = Number(p.size) - Number(p.filled_size ?? 0);
    if (!Number.isFinite(size) || size <= 0) continue;
    cents += Number(p.limit_cents) * size;
  }
  return Math.round(cents);
}

/** The Kraken cash balance, in dollars. Only USD counts as spendable cash. */
async function krakenBalanceUsd(
  userId: string,
): Promise<{ connected: boolean; balanceUsd: number | null; reason: string }> {
  const { loadKraken } = await import("@/lib/kraken-credentials.server");
  const stored = await loadKraken(userId);
  if (!stored || !stored.key) {
    return {
      connected: false,
      balanceUsd: null,
      reason: "No Kraken account is connected, so there is nothing to spend there yet.",
    };
  }
  try {
    const { balances } = await import("@/lib/kraken.server");
    const all = await balances(stored.key);
    const usd = Number(all["ZUSD"] ?? all["USD"] ?? NaN);
    if (!Number.isFinite(usd)) {
      return {
        connected: true,
        balanceUsd: null,
        reason: "Kraken did not report a US dollar balance for this account.",
      };
    }
    return { connected: true, balanceUsd: usd, reason: "" };
  } catch (e) {
    return {
      connected: true,
      balanceUsd: null,
      reason: e instanceof Error ? e.message : "Kraken did not answer the balance read.",
    };
  }
}

/** The prediction market collateral balance, in dollars. */
async function polymarketBalanceUsd(
  userId: string,
): Promise<{ connected: boolean; balanceUsd: number | null; reason: string }> {
  const { loadCredentials } = await import("@/lib/credentials.server");
  const stored = await loadCredentials(userId);
  if (!stored) {
    return {
      connected: false,
      balanceUsd: null,
      reason: "No prediction market signing key is stored, so there is nothing to spend there yet.",
    };
  }
  try {
    const { balanceAllowance } = await import("@/lib/clob.server");
    const state = await balanceAllowance({
      creds: stored.creds,
      address: stored.address,
      signatureType: stored.signatureType,
    });
    if (state.usdc === null) {
      return {
        connected: true,
        balanceUsd: null,
        reason: "The prediction market did not answer the balance read.",
      };
    }
    return { connected: true, balanceUsd: state.usdc, reason: "" };
  } catch (e) {
    return {
      connected: true,
      balanceUsd: null,
      reason: e instanceof Error ? e.message : "The prediction market balance could not be read.",
    };
  }
}

/** One venue's spendable money, live. Never a cached or assumed figure. */
export async function readVenueFunds(
  supabase: DB,
  userId: string,
  venue: FundsVenue,
): Promise<VenueFunds> {
  const [source, committed] = await Promise.all([
    venue === "kraken" ? krakenBalanceUsd(userId) : polymarketBalanceUsd(userId),
    committedCents(supabase, userId, venue),
  ]);
  const committedUsd = committed / 100;
  return {
    venue,
    connected: source.connected,
    balanceUsd: source.balanceUsd,
    committedUsd,
    availableUsd: source.balanceUsd === null ? null : source.balanceUsd - committedUsd,
    reason: source.reason,
  };
}

export interface FundsRefusal {
  readonly cap: "insufficient_funds";
  readonly detail: string;
}

/**
 * The funding check against real money. An unknown balance is a refusal too:
 * nothing is ever spent on an assumption.
 */
export function checkVenueFunds(funds: VenueFunds, requiredCents: number): FundsRefusal | null {
  if (funds.availableUsd === null) {
    return {
      cap: "insufficient_funds",
      detail:
        funds.reason ||
        "The balance at this venue could not be read, so no order can be funded from it.",
    };
  }
  const availableCents = Math.round(funds.availableUsd * 100);
  if (requiredCents <= availableCents) return null;
  return {
    cap: "insufficient_funds",
    detail: `Available $${(availableCents / 100).toFixed(2)}, required $${(requiredCents / 100).toFixed(2)}`,
  };
}
