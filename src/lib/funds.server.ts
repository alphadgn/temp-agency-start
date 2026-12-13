import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

/**
 * Real money, read from the venue that holds it. Nothing here is invented
 * here and no invented opening balance: if a balance cannot be read, it is
 * reported as unknown and the desk stands aside.
 */

type DB = SupabaseClient<Database>;

export type FundsVenue = "polymarket" | "kraken" | "robinhood";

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
  /** Cash plus every priced coin, in dollars. Null when unread. */
  readonly totalUsd: number | null;
  /** Set when these are the last figures read, not this minute's. */
  readonly staleNote: string | null;
}

/** States in which an order still has a claim on cash. */
const OPEN_STATES = ["pending", "approved", "placing", "placed", "resting", "unknown"];

async function committedCents(supabase: DB, userId: string, venue: FundsVenue, excludeProposalId?: string): Promise<number> {
  // Kraken already subtracts resting orders from free cash (hold_trade), so
  // only orders not yet at the venue are counted there.
  const states = venue !== "polymarket" ? ["pending", "approved", "placing", "unknown"] : OPEN_STATES;
  const { data, error, count } = await supabase
    .from("proposals")
    .select("id,state,limit_cents,size,filled_size", { count: "exact" })
    .eq("user_id", userId)
    .eq("venue", venue)
    .eq("mode", "live");
  if (error || count === null || count > (data?.length ?? 0)) throw new Error("Committed venue funds could not be read completely");
  let cents = 0;
  for (const p of data ?? []) {
    if (excludeProposalId !== undefined && p.id === excludeProposalId) continue;
    if (!states.includes(p.state)) continue;
    const size = Number(p.size) - Number(p.filled_size ?? 0);
    if (!Number.isFinite(size) || size <= 0) continue;
    cents += Number(p.limit_cents) * size;
  }
  return Math.round(cents);
}

/** Kraken's spendable cash in dollars: USD, USDC, USDT and fiat, after order holds. */
interface SourceRead {
  connected: boolean;
  balanceUsd: number | null;
  reason: string;
  totalUsd?: number | null;
  staleNote?: string | null;
}

async function krakenBalanceUsd(userId: string): Promise<SourceRead> {
  const { loadKraken } = await import("@/lib/kraken-credentials.server");
  const stored = await loadKraken(userId);
  if (!stored || !stored.key) {
    return {
      connected: false,
      balanceUsd: null,
      reason: "No Kraken account is connected, so there is nothing to spend there yet.",
    };
  }
  const { readKrakenBook } = await import("@/lib/kraken-book.server");
  const book = await readKrakenBook(stored.key);
  if (!book.ok) return { connected: true, balanceUsd: null, reason: book.error };
  return {
    connected: true,
    balanceUsd: book.freeCashUsd,
    reason: "",
    totalUsd: book.totalUsd,
    staleNote: book.staleNote ?? null,
  };
}

/** Robinhood buying power (already net of its own open orders), plus coins at bid. */
async function robinhoodBalanceUsd(userId: string): Promise<SourceRead> {
  const { loadRobinhood } = await import("@/lib/robinhood-credentials.server");
  const stored = await loadRobinhood(userId);
  if (!stored?.key) {
    return { connected: false, balanceUsd: null, reason: "No Robinhood account is connected, so there is nothing to spend there yet." };
  }
  try {
    const { robinhoodAdapter } = await import("@/lib/robinhood.server");
    const b = await robinhoodAdapter.balance(userId);
    return { connected: true, balanceUsd: b.cashUsd, reason: b.cashUsd === null ? "Robinhood did not report buying power in USD." : "", totalUsd: b.complete ? b.totalUsd : null };
  } catch (e) {
    return { connected: true, balanceUsd: null, reason: e instanceof Error ? e.message : "The Robinhood balance could not be read." };
  }
}

/** The prediction market collateral balance, in dollars. */
async function polymarketBalanceUsd(userId: string): Promise<SourceRead> {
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
  excludeProposalId?: string,
): Promise<VenueFunds> {
  const [source, committed] = await Promise.all([
    venue === "kraken" ? krakenBalanceUsd(userId) : venue === "robinhood" ? robinhoodBalanceUsd(userId) : polymarketBalanceUsd(userId),
    committedCents(supabase, userId, venue, excludeProposalId),
  ]);
  const committedUsd = committed / 100;
  return {
    venue,
    connected: source.connected,
    balanceUsd: source.balanceUsd,
    committedUsd,
    availableUsd: source.balanceUsd === null ? null : source.balanceUsd - committedUsd,
    reason: source.reason,
    totalUsd: source.totalUsd ?? source.balanceUsd,
    staleNote: source.staleNote ?? null,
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
