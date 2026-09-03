import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { capBreach, slippageAgainst, startOfUtcDay } from "@/domain/desk-run";
import { strategyRuleSchema, type StrategyRule } from "@/domain/strategy";

/**
 * The approve and reject routes are public by design: the single-use token in
 * the link is the only credential, and it is checked here. A replayed,
 * expired, already-decided or unknown token changes nothing and is told so
 * plainly. Nothing beyond that one proposal is ever revealed.
 */

export type DecisionState =
  | "rejected"
  | "approved"
  | "stale_price"
  | "cap_refused"
  | "expired"
  | "already_decided"
  | "unknown_token";

export interface DecisionResult {
  readonly state: DecisionState;
  readonly headline: string;
  readonly detail: string;
  readonly question: string | null;
  readonly outcome: string | null;
  readonly limitCents: number | null;
  readonly shares: number | null;
  readonly maxLossCents: number | null;
  readonly liveCents: number | null;
}

function ruleFor(params: unknown, index: number): StrategyRule | null {
  const rows = (params as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(rows)) return null;
  const parsed = strategyRuleSchema.safeParse(rows[index] ?? rows[0]);
  return parsed.success ? parsed.data : null;
}

export const decideProposal = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) =>
    z.object({ token: z.string().min(10).max(200), action: z.enum(["approve", "reject"]) }).parse(data),
  )
  .handler(async ({ data }): Promise<DecisionResult> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { sha256Hex, proposalEvent, ledgerRow } = await import("@/lib/proposals.server");

    const hash = sha256Hex(data.token);
    const column = data.action === "approve" ? "approve_token_hash" : "reject_token_hash";
    const now = Date.now();

    const { data: proposal } = await supabaseAdmin
      .from("proposals")
      .select("*")
      .eq(column, hash)
      .maybeSingle();

    const blank = { question: null, outcome: null, limitCents: null, shares: null, maxLossCents: null, liveCents: null };

    if (!proposal) {
      return {
        state: "unknown_token",
        headline: "This link is not recognised",
        detail: "No proposal matches this link. Nothing was changed.",
        ...blank,
      };
    }

    const shape = {
      question: proposal.question,
      outcome: proposal.outcome,
      limitCents: proposal.limit_cents,
      shares: proposal.shares,
      maxLossCents: proposal.max_loss_cents,
    };

    const record = async (type: Parameters<typeof proposalEvent>[0]["type"], detail: string) => {
      await supabaseAdmin.from("employment_events").insert(
        ledgerRow({
          userId: proposal.user_id,
          event: proposalEvent({
            type,
            at: now,
            tempId: proposal.temp_id,
            proposalId: proposal.id,
            market: proposal.question,
            conditionId: proposal.condition_id,
            outcome: proposal.outcome === "no" ? "no" : "yes",
            limitCents: proposal.limit_cents,
            shares: proposal.shares,
            modelCents: proposal.model_cents,
            venueCents: proposal.venue_cents,
            edgePoints: proposal.edge_points,
            edgeFloorPoints: null,
            strategyId: proposal.strategy_id,
            ruleIndex: null,
            detail,
          }),
        }),
      );
    };

    if (proposal.state !== "pending") {
      return {
        state: "already_decided",
        headline: `This proposal is already ${proposal.state.replace("_", " ")}`,
        detail: "A link can be used once. Nothing was changed.",
        ...shape,
        liveCents: null,
      };
    }

    const expiresAt = proposal.token_expires_at ? Date.parse(proposal.token_expires_at) : 0;
    if (!expiresAt || now > expiresAt) {
      await supabaseAdmin
        .from("proposals")
        .update({ state: "expired", decided_at: new Date(now).toISOString(), decided_via: "link" })
        .eq("id", proposal.id)
        .eq("state", "pending");
      await record("expired", "the approval link expired before it was used");
      return {
        state: "expired",
        headline: "This link has expired",
        detail: "Approval links last 24 hours. Nothing was bought.",
        ...shape,
        liveCents: null,
      };
    }

    if (data.action === "reject") {
      await supabaseAdmin
        .from("proposals")
        .update({ state: "rejected", decided_at: new Date(now).toISOString(), decided_via: "link" })
        .eq("id", proposal.id)
        .eq("state", "pending");
      await record("rejected", "rejected by the holder from the emailed link");
      return {
        state: "rejected",
        headline: "Rejected",
        detail: "This proposal is closed. Nothing was bought, and this decision is final.",
        ...shape,
        liveCents: null,
      };
    }

    /* ------------------------------------------------------------ approve */

    // The re-price check: read the venue again before agreeing to anything.
    const { clobYesCents } = await import("@/lib/board.server");
    const yesCents = proposal.token_id ? await clobYesCents(proposal.token_id) : null;
    const liveCents =
      yesCents === null ? null : proposal.outcome === "yes" ? yesCents : Math.round((100 - yesCents) * 10) / 10;

    // The strategy's slippage tolerance.
    let tolerance = 0;
    let rule: StrategyRule | null = null;
    if (proposal.strategy_id) {
      const { data: strategy } = await supabaseAdmin
        .from("strategies")
        .select("params")
        .eq("id", proposal.strategy_id)
        .maybeSingle();
      rule = strategy ? ruleFor(strategy.params, 0) : null;
      tolerance = rule?.slippage_points ?? 0;
    }

    if (liveCents === null) {
      await supabaseAdmin
        .from("proposals")
        .update({
          state: "stale_price",
          decided_at: new Date(now).toISOString(),
          decided_via: "link",
          error: "the venue returned no usable price at decision time",
        })
        .eq("id", proposal.id)
        .eq("state", "pending");
      await record("stale_price", "the venue returned no usable price at decision time");
      return {
        state: "stale_price",
        headline: "The venue has no usable price right now",
        detail: "Nothing was bought. A price that cannot be read is not a price to trade against.",
        ...shape,
        liveCents: null,
      };
    }

    const slip = slippageAgainst(proposal.limit_cents, liveCents, tolerance);
    if (slip.breached) {
      await supabaseAdmin
        .from("proposals")
        .update({
          state: "stale_price",
          decided_at: new Date(now).toISOString(),
          decided_via: "link",
          error: `price moved ${slip.moved.toFixed(1)}pt against you, past a ${tolerance}pt tolerance`,
        })
        .eq("id", proposal.id)
        .eq("state", "pending");
      await record(
        "stale_price",
        `proposed at ${proposal.limit_cents}c, now ${liveCents.toFixed(1)}c — ${slip.moved.toFixed(1)}pt against a ${tolerance}pt tolerance`,
      );
      return {
        state: "stale_price",
        headline: "The terms changed",
        detail: `It was ${proposal.limit_cents}c when this was proposed and it is ${liveCents.toFixed(1)}c now — ${slip.moved.toFixed(1)} points against you, past your ${tolerance} point tolerance. Nothing was bought at terms you did not agree to.`,
        ...shape,
        liveCents,
      };
    }

    // The caps, re-checked at decision time against everything already placed.
    if (rule) {
      const { data: others } = await supabaseAdmin
        .from("proposals")
        .select("state,decided_at,limit_cents,shares")
        .eq("user_id", proposal.user_id);
      const dayStart = startOfUtcDay(now);
      const openPositions = (others ?? []).filter((p) => p.state === "approved").length;
      const spentTodayCents = (others ?? [])
        .filter((p) => p.state === "approved" && p.decided_at !== null && Date.parse(p.decided_at) >= dayStart)
        .reduce((s, p) => s + p.limit_cents * p.shares, 0);
      const breach = capBreach({
        rule,
        costCents: proposal.limit_cents * proposal.shares,
        openPositions,
        spentTodayCents,
      });
      if (breach) {
        await supabaseAdmin
          .from("proposals")
          .update({
            state: "cap_refused",
            decided_at: new Date(now).toISOString(),
            decided_via: "link",
            error: `${breach.cap}: ${breach.detail}`,
          })
          .eq("id", proposal.id)
          .eq("state", "pending");
        await record("cap_refused", `${breach.cap}: ${breach.detail}`);
        return {
          state: "cap_refused",
          headline: "A cap refused this order",
          detail: `${breach.detail}. Nothing was bought.`,
          ...shape,
          liveCents,
        };
      }
    }

    const { data: updated } = await supabaseAdmin
      .from("proposals")
      .update({ state: "approved", decided_at: new Date(now).toISOString(), decided_via: "link" })
      .eq("id", proposal.id)
      .eq("state", "pending")
      .select("id");
    if (!updated || updated.length === 0) {
      return {
        state: "already_decided",
        headline: "This proposal was already decided",
        detail: "A link can be used once. Nothing was changed.",
        ...shape,
        liveCents,
      };
    }
    await record("approved", `approved at ${liveCents.toFixed(1)}c; no order has been placed yet`);

    return {
      state: "approved",
      headline: "Approved",
      detail: `The venue is at ${liveCents.toFixed(1)}c, within your tolerance. No order has been placed yet — placement arrives in the next step of the build, and this approval is on the record waiting for it.`,
      ...shape,
      liveCents,
    };
  });
