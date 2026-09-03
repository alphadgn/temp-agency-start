import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { capBreach, slippageAgainst, startOfUtcDay } from "@/domain/desk-run";
import { strategyRuleSchema, type StrategyRule } from "@/domain/strategy";

/**
 * The approve and reject routes are public by design: the single-use token in
 * the link is the only credential, and it is checked here. A replayed,
 * expired, already-decided or unknown token changes nothing and is told so
 * plainly. Nothing beyond that one proposal is ever revealed.
 *
 * Approving is split in two. `reviewProposal` is a read: it verifies the
 * token, re-prices, and changes nothing, because corporate mail gateways and
 * link scanners fetch every URL in a message before a human sees it. Only
 * `confirmProposal`, behind a second deliberate click, moves money.
 */

export type DecisionState =
  | "rejected"
  | "approved"
  | "placed"
  | "failed"
  | "unknown"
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

export interface ReviewResult extends DecisionResult {
  /** True only when a second, deliberate click can still place this order. */
  readonly confirmable: boolean;
}

function ruleFor(params: unknown, index: number | null): StrategyRule | null {
  const rows = (params as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(rows)) return null;
  const row = index === null ? rows[0] : rows[index];
  if (row === undefined) return null;
  const parsed = strategyRuleSchema.safeParse(row);
  return parsed.success ? parsed.data : null;
}

const tokenInput = (data: unknown) => z.object({ token: z.string().min(10).max(200) }).parse(data);

const blank = {
  question: null,
  outcome: null,
  limitCents: null,
  shares: null,
  maxLossCents: null,
  liveCents: null,
} as const;

type ProposalRow = {
  id: string;
  user_id: string;
  temp_id: number;
  strategy_id: string | null;
  rule_index: number | null;
  condition_id: string | null;
  token_id: string | null;
  question: string;
  outcome: string;
  limit_cents: number;
  shares: number;
  max_loss_cents: number;
  model_cents: number | null;
  venue_cents: number | null;
  edge_points: number | null;
  state: string;
  token_expires_at: string | null;
};

async function loadByToken(column: "approve_token_hash" | "reject_token_hash", token: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { sha256Hex } = await import("@/lib/proposals.server");
  const { data } = await supabaseAdmin
    .from("proposals")
    .select("*")
    .eq(column, sha256Hex(token))
    .maybeSingle();
  return (data ?? null) as ProposalRow | null;
}

async function record(
  proposal: ProposalRow,
  type:
    | "approved"
    | "rejected"
    | "expired"
    | "stale_price"
    | "cap_refused"
    | "placing"
    | "placed"
    | "failed"
    | "unknown",
  at: number,
  detail: string,
) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { proposalEvent, ledgerRow } = await import("@/lib/proposals.server");
  await supabaseAdmin.from("employment_events").insert(
    ledgerRow({
      userId: proposal.user_id,
      event: proposalEvent({
        type,
        at,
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
        ruleIndex: proposal.rule_index,
        detail,
      }),
    }),
  );
}

function shapeOf(p: ProposalRow) {
  return {
    question: p.question,
    outcome: p.outcome,
    limitCents: p.limit_cents,
    shares: p.shares,
    maxLossCents: p.max_loss_cents,
  };
}

/** The rule that produced this proposal — not rule zero. */
async function ruleForProposal(p: ProposalRow): Promise<StrategyRule | null> {
  if (!p.strategy_id) return null;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: strategy } = await supabaseAdmin
    .from("strategies")
    .select("params")
    .eq("id", p.strategy_id)
    .maybeSingle();
  return strategy ? ruleFor(strategy.params, p.rule_index) : null;
}

/** Live YES/NO cents for the proposal's own outcome, or null when unreadable. */
async function livePrice(p: ProposalRow): Promise<number | null> {
  const { clobYesCents } = await import("@/lib/board.server");
  const yesCents = p.token_id ? await clobYesCents(p.token_id) : null;
  if (yesCents === null) return null;
  return p.outcome === "yes" ? yesCents : Math.round((100 - yesCents) * 10) / 10;
}

/**
 * Open exposure and today's spend. A placed order is exposure exactly like an
 * approved one, so both count; anything settled or closed does not.
 */
async function capsFor(p: ProposalRow, now: number) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: others } = await supabaseAdmin
    .from("proposals")
    .select("state,decided_at,limit_cents,shares")
    .eq("user_id", p.user_id);
  const live = ["approved", "placing", "placed"];
  const dayStart = startOfUtcDay(now);
  return {
    openPositions: (others ?? []).filter((o) => live.includes(o.state)).length,
    spentTodayCents: (others ?? [])
      .filter((o) => live.includes(o.state) && o.decided_at !== null && Date.parse(o.decided_at) >= dayStart)
      .reduce((s, o) => s + o.limit_cents * o.shares, 0),
  };
}

/* ------------------------------------------------------------------ reject */

export const rejectProposal = createServerFn({ method: "POST" })
  .inputValidator(tokenInput)
  .handler(async ({ data }): Promise<DecisionResult> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const now = Date.now();
    const proposal = await loadByToken("reject_token_hash", data.token);
    if (!proposal) {
      return {
        state: "unknown_token",
        headline: "This link is not recognised",
        detail: "No proposal matches this link. Nothing was changed.",
        ...blank,
      };
    }
    if (proposal.state !== "pending") {
      return {
        state: "already_decided",
        headline: `This proposal is already ${proposal.state.replace("_", " ")}`,
        detail: "A link can be used once. Nothing was changed.",
        ...shapeOf(proposal),
        liveCents: null,
      };
    }
    await supabaseAdmin
      .from("proposals")
      .update({ state: "rejected", decided_at: new Date(now).toISOString(), decided_via: "link" })
      .eq("id", proposal.id)
      .eq("state", "pending");
    await record(proposal, "rejected", now, "rejected by the holder from the emailed link");
    return {
      state: "rejected",
      headline: "Rejected",
      detail: "This proposal is closed. Nothing was bought, and this decision is final.",
      ...shapeOf(proposal),
      liveCents: null,
    };
  });

/* ------------------------------------------------------------------ review */

export const reviewProposal = createServerFn({ method: "GET" })
  .inputValidator(tokenInput)
  .handler(async ({ data }): Promise<ReviewResult> => {
    const now = Date.now();
    const proposal = await loadByToken("approve_token_hash", data.token);
    if (!proposal) {
      return {
        state: "unknown_token",
        headline: "This link is not recognised",
        detail: "No proposal matches this link. Nothing was changed.",
        confirmable: false,
        ...blank,
      };
    }
    const shape = shapeOf(proposal);
    if (proposal.state !== "pending") {
      return {
        state: "already_decided",
        headline: `This proposal is already ${proposal.state.replace("_", " ")}`,
        detail: "A link can be used once. Nothing was changed.",
        confirmable: false,
        ...shape,
        liveCents: null,
      };
    }
    const expiresAt = proposal.token_expires_at ? Date.parse(proposal.token_expires_at) : 0;
    if (!expiresAt || now > expiresAt) {
      return {
        state: "expired",
        headline: "This link has expired",
        detail: "Approval links last 24 hours. Nothing was bought.",
        confirmable: false,
        ...shape,
        liveCents: null,
      };
    }

    const liveCents = await livePrice(proposal);
    if (liveCents === null) {
      return {
        state: "stale_price",
        headline: "The venue has no usable price right now",
        detail:
          "Nothing has been bought and nothing has been changed. A price that cannot be read is not a price to trade against — reload this page to try again.",
        confirmable: false,
        ...shape,
        liveCents: null,
      };
    }

    const rule = await ruleForProposal(proposal);
    const tolerance = rule?.slippage_points ?? 0;
    const slip = slippageAgainst(proposal.limit_cents, liveCents, tolerance);
    if (slip.breached) {
      return {
        state: "stale_price",
        headline: "The terms changed",
        detail: `It was ${proposal.limit_cents}c when this was proposed and it is ${liveCents.toFixed(1)}c now — ${slip.moved.toFixed(1)} points against you, past your ${tolerance} point tolerance. Nothing has been bought.`,
        confirmable: false,
        ...shape,
        liveCents,
      };
    }

    return {
      state: "approved",
      headline: "Ready to place",
      detail: `The venue is at ${liveCents.toFixed(1)}c, within your ${tolerance} point tolerance. Nothing has been placed yet.`,
      confirmable: true,
      ...shape,
      liveCents,
    };
  });

/* ----------------------------------------------------------------- confirm */

export const confirmProposal = createServerFn({ method: "POST" })
  .inputValidator(tokenInput)
  .handler(async ({ data }): Promise<DecisionResult> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const now = Date.now();
    const proposal = await loadByToken("approve_token_hash", data.token);
    if (!proposal) {
      return {
        state: "unknown_token",
        headline: "This link is not recognised",
        detail: "No proposal matches this link. Nothing was changed.",
        ...blank,
      };
    }
    const shape = shapeOf(proposal);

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
      await record(proposal, "expired", now, "the approval link expired before it was used");
      return {
        state: "expired",
        headline: "This link has expired",
        detail: "Approval links last 24 hours. Nothing was bought.",
        ...shape,
        liveCents: null,
      };
    }

    /* The re-price check: read the venue again before agreeing to anything. */
    const liveCents = await livePrice(proposal);
    const rule = await ruleForProposal(proposal);
    const tolerance = rule?.slippage_points ?? 0;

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
      await record(proposal, "stale_price", now, "the venue returned no usable price at decision time");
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
        proposal,
        "stale_price",
        now,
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

    /* The caps, re-checked at decision time against everything already live. */
    if (rule) {
      const { openPositions, spentTodayCents } = await capsFor(proposal, now);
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
        await record(proposal, "cap_refused", now, `${breach.cap}: ${breach.detail}`);
        return {
          state: "cap_refused",
          headline: "A cap refused this order",
          detail: `${breach.detail}. Nothing was bought.`,
          ...shape,
          liveCents,
        };
      }
    }

    /* Claim the proposal. One row, one transition, so a replay changes nothing. */
    const { data: claimed } = await supabaseAdmin
      .from("proposals")
      .update({ state: "placing", decided_at: new Date(now).toISOString(), decided_via: "link" })
      .eq("id", proposal.id)
      .eq("state", "pending")
      .select("id");
    if (!claimed || claimed.length === 0) {
      return {
        state: "already_decided",
        headline: "This proposal was already decided",
        detail: "A link can be used once. Nothing was changed.",
        ...shape,
        liveCents,
      };
    }
    await record(proposal, "approved", now, `approved by the holder at ${liveCents.toFixed(1)}c`);

    /* The gates, all of them, before the key is ever read. */
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("trading_enabled")
      .eq("id", proposal.user_id)
      .maybeSingle();

    const stop = async (headline: string, detail: string) => {
      await supabaseAdmin
        .from("proposals")
        .update({ state: "approved", error: detail })
        .eq("id", proposal.id);
      await record(proposal, "failed", Date.now(), detail);
      return {
        state: "approved" as const,
        headline,
        detail,
        ...shape,
        liveCents,
      };
    };

    if (profile?.trading_enabled !== true) {
      return stop(
        "Approved, but trading is switched off",
        "Trading is off for this account, so no order was sent. The approval is on the record; turn trading on from Wallet to place orders.",
      );
    }
    if (!proposal.token_id) {
      return stop(
        "Approved, but this market has no tradable token",
        "The venue token for this market is not on the proposal, so no order could be sent.",
      );
    }

    const { loadCredentials } = await import("@/lib/credentials.server");
    let stored: Awaited<ReturnType<typeof loadCredentials>>;
    try {
      stored = await loadCredentials(proposal.user_id);
    } catch {
      return stop(
        "Approved, but the signing key could not be read",
        "The stored key could not be decrypted, so no order was sent.",
      );
    }
    if (!stored) {
      return stop(
        "Approved, but no signing key is stored",
        "There is no signing key on this account, so no order was sent.",
      );
    }

    const { placeLimitBuy } = await import("@/lib/clob.server");
    await record(proposal, "placing", Date.now(), `sending BUY ${proposal.shares} at ${proposal.limit_cents}c to the venue`);

    let result: Awaited<ReturnType<typeof placeLimitBuy>>;
    try {
      result = await placeLimitBuy({
        privateKey: stored.privateKey,
        creds: stored.creds,
        tokenId: proposal.token_id,
        limitCents: proposal.limit_cents,
        shares: proposal.shares,
        signatureType: stored.signatureType,
        funderAddress: stored.funderAddress,
      });
    } catch {
      result = {
        kind: "unknown",
        detail: "the request to the venue did not complete and its outcome cannot be read",
      };
    }

    if (result.kind === "placed") {
      await supabaseAdmin
        .from("proposals")
        .update({ state: "placed", order_id: result.orderId, error: null })
        .eq("id", proposal.id);
      const detail = `order ${result.orderId} placed: BUY ${result.shares} ${proposal.outcome.toUpperCase()} at ${result.priceCents}c`;
      await record(proposal, "placed", Date.now(), detail);

      const { financialResultRow } = await import("@/lib/proposals.server");
      await supabaseAdmin.from("employment_events").insert(
        financialResultRow({
          userId: proposal.user_id,
          at: Date.now(),
          tempId: proposal.temp_id,
          positionId: proposal.id,
          market: proposal.question,
          outcome: proposal.outcome === "no" ? "no" : "yes",
          shares: result.shares,
          costCents: result.priceCents,
          markCents: liveCents,
        }),
      );

      return {
        state: "placed",
        headline: "Placed",
        detail: `${detail}. The most this position can lose is $${((result.shares * result.priceCents) / 100).toFixed(2)}, which is exactly what it cost.`,
        ...shape,
        liveCents,
      };
    }

    if (result.kind === "failed") {
      await supabaseAdmin
        .from("proposals")
        .update({ state: "failed", error: result.error })
        .eq("id", proposal.id);
      await record(proposal, "failed", Date.now(), `the venue refused the order: ${result.error}`);
      return {
        state: "failed",
        headline: "The venue refused this order",
        detail: `Nothing was bought. The venue said: ${result.error}`,
        ...shape,
        liveCents,
      };
    }

    await supabaseAdmin
      .from("proposals")
      .update({ state: "unknown", error: result.detail })
      .eq("id", proposal.id);
    await record(proposal, "unknown", Date.now(), result.detail);
    return {
      state: "unknown",
      headline: "The outcome of this order is unknown",
      detail: `${result.detail}. This app will not claim a fill it cannot read — check your open orders on Polymarket before doing anything else.`,
      ...shape,
      liveCents,
    };
  });
