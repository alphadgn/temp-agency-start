import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  DEFAULT_STARTING_BALANCE_CENTS,
  foldAccount,
  fundingShortfall,
  type AccountBalance,
  type AccountEntry,
  type AccountEntryKind,
  type FundingRefusal,
} from "@/domain/account";
import { DEFAULT_TAKER_RATE } from "@/domain/fees";

/**
 * The trading account, server side. Every entry is written here and nowhere
 * else: the browser has no INSERT on the journal, so a balance cannot be
 * talked up from the client.
 */

type DB = SupabaseClient<Database>;

export interface AccountState {
  readonly mode: "paper" | "live";
  readonly startingBalanceCents: number;
  readonly feeRate: number;
  readonly balance: AccountBalance;
}

/** Paper opens itself the first time it is asked for. Live opens at zero. */
export async function ensureAccount(
  supabase: DB,
  userId: string,
  mode: "paper" | "live",
): Promise<void> {
  const { data } = await supabase
    .from("trading_accounts")
    .select("user_id")
    .eq("user_id", userId)
    .eq("mode", mode)
    .maybeSingle();
  if (data) return;

  const startingBalanceCents = mode === "paper" ? DEFAULT_STARTING_BALANCE_CENTS : 0;
  await supabase.from("trading_accounts").insert({
    user_id: userId,
    mode,
    starting_balance_cents: startingBalanceCents,
    fee_rate: DEFAULT_TAKER_RATE,
  });
  if (startingBalanceCents > 0) {
    await postEntry(supabase, {
      userId,
      mode,
      kind: "funding",
      amountCents: startingBalanceCents,
      note: `opening paper balance of $${(startingBalanceCents / 100).toFixed(2)}`,
    });
  }
}

export async function readAccount(
  supabase: DB,
  userId: string,
  mode: "paper" | "live",
): Promise<AccountState> {
  await ensureAccount(supabase, userId, mode);

  const [{ data: account }, { data: rows }] = await Promise.all([
    supabase
      .from("trading_accounts")
      .select("starting_balance_cents,fee_rate")
      .eq("user_id", userId)
      .eq("mode", mode)
      .maybeSingle(),
    supabase
      .from("account_entries")
      .select("kind,amount_cents")
      .eq("user_id", userId)
      .eq("mode", mode)
      .order("at", { ascending: true }),
  ]);

  const entries: AccountEntry[] = (rows ?? []).map((r) => ({
    kind: r.kind as AccountEntryKind,
    amountCents: Number(r.amount_cents),
  }));

  return {
    mode,
    startingBalanceCents: account?.starting_balance_cents ?? 0,
    feeRate: account?.fee_rate ?? DEFAULT_TAKER_RATE,
    balance: foldAccount(entries),
  };
}

export interface PostEntryInput {
  readonly userId: string;
  readonly mode: "paper" | "live";
  readonly kind: AccountEntryKind;
  /** Signed cents. A debit and a fee are negative. */
  readonly amountCents: number;
  readonly note: string;
  readonly proposalId?: string | null;
}

export async function postEntry(supabase: DB, input: PostEntryInput): Promise<void> {
  const { error } = await supabase.from("account_entries").insert({
    user_id: input.userId,
    mode: input.mode,
    kind: input.kind,
    amount_cents: Math.round(input.amountCents),
    note: input.note,
    proposal_id: input.proposalId ?? null,
  });
  if (error) throw new Error(error.message);
}

/**
 * Reset the paper book. It does not erase the journal — nothing here ever
 * does. It posts the correcting entry that brings the balance back to the
 * opening figure, so the record still says what happened.
 */
export async function resetPaperAccount(
  supabase: DB,
  userId: string,
  startingBalanceCents?: number,
): Promise<AccountState> {
  const state = await readAccount(supabase, userId, "paper");
  const target = startingBalanceCents ?? state.startingBalanceCents;
  if (startingBalanceCents !== undefined) {
    await supabase
      .from("trading_accounts")
      .update({ starting_balance_cents: Math.round(startingBalanceCents) })
      .eq("user_id", userId)
      .eq("mode", "paper");
  }
  const delta = target - state.balance.balanceCents;
  if (delta !== 0) {
    await postEntry(supabase, {
      userId,
      mode: "paper",
      kind: "reset",
      amountCents: delta,
      note: `paper book reset to $${(target / 100).toFixed(2)}`,
    });
  }
  return readAccount(supabase, userId, "paper");
}

/** Reserving capital for a resting order. Released when it fills or dies. */
export async function reserve(
  supabase: DB,
  input: { userId: string; mode: "paper" | "live"; amountCents: number; proposalId: string; note: string },
): Promise<void> {
  await postEntry(supabase, { ...input, kind: "reserve", amountCents: Math.abs(input.amountCents) });
}

export async function release(
  supabase: DB,
  input: { userId: string; mode: "paper" | "live"; amountCents: number; proposalId: string; note: string },
): Promise<void> {
  await postEntry(supabase, {
    ...input,
    kind: "release",
    amountCents: -Math.abs(input.amountCents),
  });
}

/** The funding check. An order the book cannot pay for is refused by name. */
export function checkFunds(
  state: AccountState,
  requiredCents: number,
): FundingRefusal | null {
  return fundingShortfall(state.balance, requiredCents);
}
