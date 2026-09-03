import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { feeForFill } from "@/domain/fees";

/**
 * One settlement path for both books. A paper fill and a live fill produce
 * exactly the same receipt — the same journal entries, the same proposal
 * state, the same ledger event — because a paper book that is bookkept
 * differently from the live one is not a rehearsal, it is a different game.
 */

export interface SettleProposal {
  readonly id: string;
  readonly userId: string;
  readonly tempId: number;
  readonly question: string;
  readonly venue: "polymarket" | "kraken";
  readonly mode: "paper" | "live";
  readonly limitCents: number;
  readonly size: number;
  /** Cents still reserved against this order, when the caller knows it. */
  readonly reservedCents: number | null;
}

export interface SettleInput {
  readonly proposal: SettleProposal;
  readonly outcome: "yes" | "no" | null;
  readonly filledSize: number;
  readonly priceCents: number;
  /** What is still working at the venue. Its reservation is not released. */
  readonly restingSize: number;
  readonly simulated: boolean;
  /** The venue's own fee, when it reported one. Paper computes its own. */
  readonly venueFeeCents?: number | null;
  readonly settled?: boolean;
  readonly markCents?: number | null;
}

/**
 * Posts the money and the record for a fill, and returns the fee charged.
 * Never rounds the quantity: a fractional spot fill is a fractional fill.
 */
export async function settleFill(input: SettleInput): Promise<number> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const supabase = supabaseAdmin as SupabaseClient<Database>;
  const { readAccount, postEntry, release } = await import("@/lib/account.server");
  const { financialResultRow } = await import("@/lib/proposals.server");

  const p = input.proposal;
  const account = await readAccount(supabase, p.userId, p.mode);
  const feeCents =
    input.venueFeeCents ??
    feeForFill({
      venue: p.venue,
      size: input.filledSize,
      priceCents: input.priceCents,
      rate: account.feeRate,
    });
  const costCents = input.filledSize * input.priceCents;

  // Release what was withheld for the part that is no longer working, then
  // pay for what actually filled. Reserving and spending are separate facts.
  const reserved = p.reservedCents ?? Math.round(p.limitCents * p.size);
  const stillWorkingCents = Math.round(input.restingSize * p.limitCents);
  const toRelease = Math.max(0, reserved - stillWorkingCents);
  if (toRelease > 0) {
    await release(supabase, {
      userId: p.userId,
      mode: p.mode,
      amountCents: toRelease,
      proposalId: p.id,
      note: `released on fill of ${input.filledSize} @ ${input.priceCents}c`,
    });
  }

  if (input.filledSize > 0) {
    await postEntry(supabase, {
      userId: p.userId,
      mode: p.mode,
      kind: "debit",
      amountCents: -Math.round(costCents),
      note: `bought ${input.filledSize} @ ${input.priceCents}c on ${p.venue}`,
      proposalId: p.id,
    });
    if (feeCents > 0) {
      await postEntry(supabase, {
        userId: p.userId,
        mode: p.mode,
        kind: "fee",
        amountCents: -Math.round(feeCents),
        note: `${p.venue} fee on ${input.filledSize} @ ${input.priceCents}c`,
        proposalId: p.id,
      });
    }
  }

  await supabase
    .from("proposals")
    .update({
      state: input.restingSize > 0 ? "resting" : "placed",
      filled_size: input.filledSize,
      avg_fill_cents: input.priceCents,
      fee_cents: Math.round(feeCents),
      error: null,
      last_reconciled_at: new Date().toISOString(),
    })
    .eq("id", p.id);

  if (input.filledSize > 0) {
    await supabase.from("employment_events").insert(
      financialResultRow({
        userId: p.userId,
        at: Date.now(),
        tempId: p.tempId,
        positionId: p.id,
        market: p.question,
        outcome: input.outcome,
        shares: input.filledSize,
        costCents: input.priceCents,
        markCents: input.markCents === undefined ? input.priceCents : input.markCents,
        settled: input.settled ?? false,
        simulated: input.simulated,
        mode: p.mode,
        feeCents: Math.round(feeCents),
      }),
    );
  }

  return feeCents;
}
