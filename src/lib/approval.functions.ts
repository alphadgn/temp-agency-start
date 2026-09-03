import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { capBreach, concentrationBreach, slippageAgainst, startOfUtcDay } from "@/domain/desk-run";
import { slippageBps, strategyRuleSchema, type StrategyRule } from "@/domain/strategy";
import { feeForFill } from "@/domain/fees";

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
  | "resting"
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
  /** One quantity for both venues: shares on a prediction, base units on spot. */
  size: number;
  filled_size: number;
  fee_cents: number;
  max_loss_cents: number;
  model_cents: number | null;
  venue_cents: number | null;
  edge_points: number | null;
  state: string;
  token_expires_at: string | null;
  symbol: string | null;
  bucket: string | null;
  expiry_at: string | null;
  mode: string | null;
  venue: string | null;
  pair: string | null;
  userref: number | null;
};

/** Which venue this proposal belongs to. Polymarket unless it says otherwise. */
function venueOf(p: ProposalRow): "polymarket" | "kraken" {
  return p.venue === "kraken" ? "kraken" : "polymarket";
}

/** Which book a proposal belongs to. The two never share caps or totals. */
function bookOf(p: ProposalRow): "paper" | "live" {
  return p.mode === "live" ? "live" : "paper";
}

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
        outcome:
          venueOf(proposal) === "kraken" ? null : proposal.outcome === "no" ? "no" : "yes",
        limitCents: proposal.limit_cents,
        shares: proposal.size,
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
    shares: p.size,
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
  if (venueOf(p) === "kraken") return krakenAskCents(p);
  const { liveCostCents } = await import("@/lib/board.server");
  if (!p.token_id) return null;
  return liveCostCents(p.token_id, p.outcome === "yes" ? "yes" : "no");
}

/** What it costs to buy one unit at Kraken right now, in cents. */
async function krakenAskCents(p: ProposalRow): Promise<number | null> {
  if (!p.pair) return null;
  const { assetPairs, ticker } = await import("@/lib/kraken.server");
  try {
    const spec = (await assetPairs()).get(p.pair);
    if (!spec) return null;
    const top = await ticker(spec);
    return top.ask === null ? null : top.ask * 100;
  } catch {
    return null;
  }
}

/**
 * Open exposure and today's spend. A placed order is exposure exactly like an
 * approved one, so both count; anything settled or closed does not.
 */
async function capsFor(p: ProposalRow, now: number) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: others } = await supabaseAdmin
    .from("proposals")
    .select("id,state,decided_at,limit_cents,size,symbol,bucket")
    .eq("user_id", p.user_id)
    .eq("mode", bookOf(p));
  // Resting size is committed capital even though it is not owned yet.
  const live = ["approved", "placing", "placed", "resting"];
  const dayStart = startOfUtcDay(now);
  const rows = (others ?? []).filter((o) => live.includes(o.state) && o.id !== p.id);
  return {
    openPositions: rows.length,
    spentTodayCents: rows
      .filter((o) => o.decided_at !== null && Date.parse(o.decided_at) >= dayStart)
      .reduce((s, o) => s + o.limit_cents * o.size, 0),
    symbolExposureCents: rows
      .filter((o) => o.symbol !== null && o.symbol === p.symbol)
      .reduce((s, o) => s + o.limit_cents * o.size, 0),
    bucketExposureCents: rows
      .filter((o) => o.bucket !== null && o.bucket === p.bucket)
      .reduce((s, o) => s + o.limit_cents * o.size, 0),
  };
}

/* ------------------------------------------------------------------ reject */

async function rejectCore(
  proposal: ProposalRow | null,
  now: number,
  via: "link" | "app",
): Promise<DecisionResult> {
  {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (!proposal) {
      return {
        state: "unknown_token",
        headline: "This proposal is not recognised",
        detail: "No proposal matches. Nothing was changed.",
        ...blank,
      };
    }
    if (proposal.state !== "pending") {
      return {
        state: "already_decided",
        headline: `This proposal is already ${proposal.state.replace("_", " ")}`,
        detail: "A proposal is decided once. Nothing was changed.",
        ...shapeOf(proposal),
        liveCents: null,
      };
    }
    await supabaseAdmin
      .from("proposals")
      .update({ state: "rejected", decided_at: new Date(now).toISOString(), decided_via: via })
      .eq("id", proposal.id)
      .eq("state", "pending");
    await record(
      proposal,
      "rejected",
      now,
      via === "app" ? "rejected by the holder in the app" : "rejected by the holder from the emailed link",
    );
    return {
      state: "rejected",
      headline: "Rejected",
      detail: "This proposal is closed. Nothing was bought, and this decision is final.",
      ...shapeOf(proposal),
      liveCents: null,
    };
  }
}

export const rejectProposal = createServerFn({ method: "POST" })
  .inputValidator(tokenInput)
  .handler(async ({ data }): Promise<DecisionResult> =>
    rejectCore(await loadByToken("reject_token_hash", data.token), Date.now(), "link"),
  );

/* ------------------------------------------------------------------ review */

async function reviewCore(proposal: ProposalRow | null, now: number): Promise<ReviewResult> {
  {
    if (!proposal) {
      return {
        state: "unknown_token",
        headline: "This proposal is not recognised",
        detail: "No proposal matches. Nothing was changed.",
        confirmable: false,
        ...blank,
      };
    }
    const shape = shapeOf(proposal);
    if (proposal.state !== "pending") {
      return {
        state: "already_decided",
        headline: `This proposal is already ${proposal.state.replace("_", " ")}`,
        detail: "A proposal is decided once. Nothing was changed.",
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
    const tolerance = slippageBps(rule);
    const slip = slippageAgainst(proposal.limit_cents, liveCents, tolerance);
    if (slip.breached) {
      return {
        state: "stale_price",
        headline: "The terms changed",
        detail: `It was ${proposal.limit_cents}c when this was proposed and it is ${liveCents.toFixed(1)}c now — ${slip.movedBps}bp against you, past your ${tolerance}bp tolerance. Nothing has been bought.`,
        confirmable: false,
        ...shape,
        liveCents,
      };
    }

    return {
      state: "approved",
      headline: "Ready to place",
      detail: `The venue is at ${liveCents.toFixed(1)}c, within your ${tolerance}bp tolerance. Nothing has been placed yet.`,
      confirmable: true,
      ...shape,
      liveCents,
    };
  }
}

export const reviewProposal = createServerFn({ method: "GET" })
  .inputValidator(tokenInput)
  .handler(async ({ data }): Promise<ReviewResult> =>
    reviewCore(await loadByToken("approve_token_hash", data.token), Date.now()),
  );

/* ----------------------------------------------------------------- confirm */

async function confirmCore(
  proposal: ProposalRow | null,
  now: number,
  via: "link" | "app",
): Promise<DecisionResult> {
  {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (!proposal) {
      return {
        state: "unknown_token",
        headline: "This proposal is not recognised",
        detail: "No proposal matches. Nothing was changed.",
        ...blank,
      };
    }
    const shape = shapeOf(proposal);

    if (proposal.state !== "pending") {
      return {
        state: "already_decided",
        headline: `This proposal is already ${proposal.state.replace("_", " ")}`,
        detail: "A proposal is decided once. Nothing was changed.",
        ...shape,
        liveCents: null,
      };
    }

    const expiresAt = proposal.token_expires_at ? Date.parse(proposal.token_expires_at) : 0;
    if (!expiresAt || now > expiresAt) {
      await supabaseAdmin
        .from("proposals")
        .update({ state: "expired", decided_at: new Date(now).toISOString(), decided_via: via })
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
    const tolerance = slippageBps(rule);

    if (liveCents === null) {
      await supabaseAdmin
        .from("proposals")
        .update({
          state: "stale_price",
          decided_at: new Date(now).toISOString(),
          decided_via: via,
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
          decided_via: via,
          error: `price moved ${slip.movedBps}bp against you, past a ${tolerance}bp tolerance`,
        })
        .eq("id", proposal.id)
        .eq("state", "pending");
      await record(
        proposal,
        "stale_price",
        now,
        `proposed at ${proposal.limit_cents}c, now ${liveCents.toFixed(1)}c — ${slip.movedBps}bp against a ${tolerance}bp tolerance`,
      );
      return {
        state: "stale_price",
        headline: "The terms changed",
        detail: `It was ${proposal.limit_cents}c when this was proposed and it is ${liveCents.toFixed(1)}c now — ${slip.movedBps}bp against you, past your ${tolerance}bp tolerance. Nothing was bought at terms you did not agree to.`,
        ...shape,
        liveCents,
      };
    }

    /* The caps, re-checked at decision time against everything already live. */
    if (rule) {
      const caps = await capsFor(proposal, now);
      const { openPositions, spentTodayCents } = caps;
      const costCents = proposal.limit_cents * proposal.size;
      const breach =
        capBreach({ rule, costCents, openPositions, spentTodayCents }) ??
        (proposal.symbol && proposal.bucket
          ? concentrationBreach({
              rule,
              symbol: proposal.symbol,
              bucket: proposal.bucket,
              costCents,
              symbolExposureCents: caps.symbolExposureCents,
              bucketExposureCents: caps.bucketExposureCents,
            })
          : null);
      if (breach) {
        await supabaseAdmin
          .from("proposals")
          .update({
            state: "cap_refused",
            decided_at: new Date(now).toISOString(),
            decided_via: via,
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

    /*
     * The money check. Paper has its own account and live reads custody, and
     * an order neither can fund is refused with both numbers said out loud.
     * Capital already reserved against resting orders is not available twice.
     */
    const { readAccount, checkFunds, reserve } = await import("@/lib/account.server");
    const book = bookOf(proposal);
    const account = await readAccount(supabaseAdmin, proposal.user_id, book);
    const costCents = proposal.limit_cents * proposal.size;
    const estimatedFeeCents = feeForFill({
      venue: venueOf(proposal),
      size: proposal.size,
      priceCents: proposal.limit_cents,
      rate: account.feeRate,
    });
    const requiredCents = Math.round(costCents + estimatedFeeCents);
    const short = checkFunds(account, requiredCents);
    if (short) {
      await supabaseAdmin
        .from("proposals")
        .update({
          state: "cap_refused",
          decided_at: new Date(now).toISOString(),
          decided_via: via,
          error: `${short.cap}: ${short.detail}`,
        })
        .eq("id", proposal.id)
        .eq("state", "pending");
      await record(proposal, "cap_refused", now, `${short.cap}: ${short.detail}`);
      return {
        state: "cap_refused",
        headline: "The account cannot fund this order",
        detail: `${short.detail}. Nothing was bought.`,
        ...shape,
        liveCents,
      };
    }

    /* Claim the proposal. One row, one transition, so a replay changes nothing. */
    const { data: claimed } = await supabaseAdmin
      .from("proposals")
      .update({ state: "placing", decided_at: new Date(now).toISOString(), decided_via: via })
      .eq("id", proposal.id)
      .eq("state", "pending")
      .select("id");
    if (!claimed || claimed.length === 0) {
      return {
        state: "already_decided",
        headline: "This proposal was already decided",
        detail: "A proposal is decided once. Nothing was changed.",
        ...shape,
        liveCents,
      };
    }
    await record(
      proposal,
      "approved",
      now,
      `approved by the holder ${via === "app" ? "in the app" : "from the emailed link"} at ${liveCents.toFixed(1)}c`,
    );

    // Capital is withheld the moment the order is live. A resting order is not
    // free: it is money that cannot fund a second order.
    await reserve(supabaseAdmin, {
      userId: proposal.user_id,
      mode: book,
      amountCents: requiredCents,
      proposalId: proposal.id,
      note: `reserved for ${proposal.size} @ ${proposal.limit_cents}c`,
    });

    /*
     * Paper. Everything above this line already ran: the live re-price, the
     * caps, the supervisor's rule. Only the fill is simulated, and it is
     * simulated pessimistically — at the ask, capped at the size the book was
     * actually showing, resting when the limit is under the ask.
     */
    if (bookOf(proposal) === "paper") {
      return paperFill(proposal, shape, liveCents);
    }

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
    if (venueOf(proposal) === "kraken") {
      return placeKrakenOrder(proposal, shape, liveCents, stop);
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
    await record(proposal, "placing", Date.now(), `sending BUY ${proposal.size} at ${proposal.limit_cents}c to the venue`);

    let result: Awaited<ReturnType<typeof placeLimitBuy>>;
    try {
      result = await placeLimitBuy({
        privateKey: stored.privateKey,
        creds: stored.creds,
        tokenId: proposal.token_id,
        limitCents: proposal.limit_cents,
        shares: proposal.size,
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
      const detail = `order ${result.orderId} accepted by the venue: BUY ${result.shares} ${proposal.outcome.toUpperCase()} at ${result.priceCents}c`;
      await record(proposal, "placed", Date.now(), detail);
      // An accepted GTC order is not a fill. The position is written when the
      // venue says shares actually filled, and not one moment earlier.

      return {
        state: "placed",
        headline: "Sent to the venue",
        detail: `${detail}. It is a resting limit order until the venue fills it — you do not own these shares yet. The most it can commit is $${((result.shares * result.priceCents) / 100).toFixed(2)}, which is exactly what it would cost.`,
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
  }
}

export const confirmProposal = createServerFn({ method: "POST" })
  .inputValidator(tokenInput)
  .handler(async ({ data }): Promise<DecisionResult> =>
    confirmCore(await loadByToken("approve_token_hash", data.token), Date.now(), "link"),
  );


/* ------------------------------------------------------------------- paper */

/**
 * Simulate the fill of an already-approved paper order. No wallet, no
 * credentials, no `trading_enabled` — but no flattery either.
 */
async function paperFill(
  proposal: ProposalRow,
  shape: ReturnType<typeof shapeOf>,
  liveCents: number,
): Promise<DecisionResult> {
  if (venueOf(proposal) === "kraken") return paperFillKraken(proposal, shape, liveCents);

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { clobBook, gammaMarketByCondition } = await import("@/lib/board.server");
  const { simulateFill } = await import("@/domain/paper-fill");

  if (!proposal.token_id) {
    const detail = "the venue token for this market is not on the proposal, so no fill could be simulated";
    await supabaseAdmin.from("proposals").update({ state: "approved", error: detail }).eq("id", proposal.id);
    await record(proposal, "failed", Date.now(), detail);
    return { state: "approved", headline: "Approved on paper, but there is nothing to fill against", detail, ...shape, liveCents };
  }

  const read = await clobBook(proposal.token_id);
  if (!read.ok) {
    const detail = `the book could not be read at decision time: ${read.reason}`;
    await supabaseAdmin.from("proposals").update({ state: "approved", error: detail }).eq("id", proposal.id);
    await record(proposal, "failed", Date.now(), detail);
    return { state: "approved", headline: "Approved on paper, but the book could not be read", detail, ...shape, liveCents };
  }

  // Buying NO takes the YES bid side, so the depth that matters is that side's.
  const yes = proposal.outcome !== "no";
  const askCents = yes ? read.book.askCents : Math.round((100 - read.book.bidCents) * 10) / 10;
  const askShares = yes ? read.book.askShares : read.book.bidShares;

  const gamma = proposal.condition_id ? await gammaMarketByCondition(proposal.condition_id) : null;
  const fill = simulateFill({
    limitCents: proposal.limit_cents,
    shares: proposal.size,
    book: { askCents, askShares },
    orderMinSizeShares: gamma?.orderMinSize ?? null,
    tickCents: gamma?.tickCents ?? null,
  });

  if (fill.kind === "refused") {
    await supabaseAdmin.from("proposals").update({ state: "failed", error: fill.reason }).eq("id", proposal.id);
    await record(proposal, "failed", Date.now(), `paper: ${fill.reason}`);
    return {
      state: "failed",
      headline: "The venue's own rules refused this order",
      detail: `Nothing was filled, on paper or anywhere else: ${fill.reason}.`,
      ...shape,
      liveCents,
    };
  }

  if (fill.kind === "resting") {
    await supabaseAdmin
      .from("proposals")
      .update({ state: "resting", filled_size: 0, error: null, last_reconciled_at: new Date().toISOString() })
      .eq("id", proposal.id);
    await record(proposal, "placed", Date.now(), `paper: ${fill.detail}`);
    return {
      state: "resting",
      headline: "Resting on paper — nothing filled",
      detail: `${fill.detail}. Most resting orders expire unfilled, which is exactly what happens at the venue.`,
      ...shape,
      liveCents,
    };
  }

  const { settleFill } = await import("@/lib/settle.server");
  const feeCents = await settleFill({
    proposal: {
      id: proposal.id,
      userId: proposal.user_id,
      tempId: proposal.temp_id,
      question: proposal.question,
      venue: "polymarket",
      mode: "paper",
      limitCents: proposal.limit_cents,
      size: proposal.size,
      reservedCents: null,
    },
    outcome: proposal.outcome === "no" ? "no" : "yes",
    filledSize: fill.filledShares,
    priceCents: fill.priceCents ?? proposal.limit_cents,
    restingSize: fill.restingShares,
    simulated: true,
  });

  await record(proposal, "placed", Date.now(), `paper: ${fill.detail}, fee $${(feeCents / 100).toFixed(2)}`);
  return {
    state: fill.restingShares > 0 ? "resting" : "placed",
    headline: "Filled on paper",
    detail: `${fill.detail}. It cost $${((fill.filledShares * (fill.priceCents ?? 0)) / 100).toFixed(2)} of paper money, which is exactly the most it can lose.`,
    ...shape,
    liveCents,
  };
}


/* ------------------------------------------------------------------ in app */

/**
 * The same decision, made in the app instead of the mailbox. It runs exactly
 * the same review, re-price, cap and supervisor path as the emailed link — the
 * only difference is what proved who you are. A proposal is still consumed
 * exactly once, whichever door it came through.
 */
async function loadOwn(id: string, userId: string): Promise<ProposalRow | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("proposals")
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  return (data ?? null) as ProposalRow | null;
}

const idInput = (data: unknown) => z.object({ id: z.string().uuid() }).parse(data);

export const reviewOwnProposal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(idInput)
  .handler(async ({ data, context }): Promise<ReviewResult> =>
    reviewCore(await loadOwn(data.id, context.userId), Date.now()),
  );

export const confirmOwnProposal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(idInput)
  .handler(async ({ data, context }): Promise<DecisionResult> =>
    confirmCore(await loadOwn(data.id, context.userId), Date.now(), "app"),
  );

export const rejectOwnProposal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(idInput)
  .handler(async ({ data, context }): Promise<DecisionResult> =>
    rejectCore(await loadOwn(data.id, context.userId), Date.now(), "app"),
  );


/* ------------------------------------------------------------------ Kraken */

/**
 * A paper Kraken order fills at the book and never at the mid: it crosses the
 * ask, and a limit under the ask rests instead of pretending to trade.
 */
async function paperFillKraken(
  proposal: ProposalRow,
  shape: ReturnType<typeof shapeOf>,
  liveCents: number,
): Promise<DecisionResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const askCents = await krakenAskCents(proposal);
  const volume = proposal.size;

  if (askCents === null || volume <= 0) {
    const detail = "Kraken would not quote this pair at decision time, so no fill could be simulated";
    await supabaseAdmin.from("proposals").update({ state: "approved", error: detail }).eq("id", proposal.id);
    await record(proposal, "failed", Date.now(), detail);
    return { state: "approved", headline: "Approved on paper, but there was nothing to fill against", detail, ...shape, liveCents };
  }

  if (askCents > proposal.limit_cents) {
    await supabaseAdmin
      .from("proposals")
      .update({ state: "resting", filled_size: 0, error: null, last_reconciled_at: new Date().toISOString() })
      .eq("id", proposal.id);
    const detail = `paper: the ask is ${(askCents / 100).toFixed(2)} against a limit of ${(proposal.limit_cents / 100).toFixed(2)}, so the order rests unfilled`;
    await record(proposal, "placed", Date.now(), detail);
    return {
      state: "resting",
      headline: "Resting on paper — nothing filled",
      detail: `${detail}. Most resting orders expire unfilled, which is exactly what happens at the venue.`,
      ...shape,
      liveCents,
    };
  }

  const costUsd = (volume * askCents) / 100;
  const { settleFill } = await import("@/lib/settle.server");
  const feeCents = await settleFill({
    proposal: {
      id: proposal.id,
      userId: proposal.user_id,
      tempId: proposal.temp_id,
      question: proposal.question,
      venue: "kraken",
      mode: "paper",
      limitCents: proposal.limit_cents,
      size: proposal.size,
      reservedCents: null,
    },
    outcome: null,
    filledSize: volume,
    priceCents: askCents,
    restingSize: 0,
    simulated: true,
  });
  const detail = `paper: bought ${volume} ${proposal.pair ?? "spot"} by crossing the ask at ${(askCents / 100).toFixed(2)}`;
  await record(proposal, "placed", Date.now(), `${detail}, fee $${(feeCents / 100).toFixed(2)}`);

  return {
    state: "placed",
    headline: "Filled on paper",
    detail: `${detail}. It cost $${costUsd.toFixed(2)} of paper money plus $${(feeCents / 100).toFixed(2)} of fee, which is exactly the most it can lose.`,
    ...shape,
    liveCents,
  };
}

/**
 * Live Kraken placement. Buy-only, limit-only, no leverage and no
 * `reduce_only`, pre-flighted with the venue's own `validate=true` before
 * anything is actually sent.
 */
async function placeKrakenOrder(
  proposal: ProposalRow,
  shape: ReturnType<typeof shapeOf>,
  liveCents: number,
  stop: (headline: string, detail: string) => Promise<DecisionResult>,
): Promise<DecisionResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { loadKraken } = await import("@/lib/kraken-credentials.server");
  const { assetPairs, preflightOrder, placeSpotOrder } = await import("@/lib/kraken.server");
  const { allowlistPermits } = await import("@/domain/kraken");

  const account = await loadKraken(proposal.user_id);
  if (!account) return stop("Approved, but Kraken is not configured", "Kraken is not configured on this account, so no order was sent.");
  if (!account.canTrade || account.key === null)
    return stop(
      "Approved, but this Kraken connection cannot place orders",
      `The connection on ${account.accountLabel} is read-only, so no order was sent.`,
    );
  if (!proposal.pair || !proposal.size)
    return stop("Approved, but this proposal has no pair to trade", "The pair or the volume is missing from the proposal, so no order was sent.");

  const permitted = allowlistPermits(account.allowlist, proposal.pair);
  if (!permitted.allowed) return stop("Approved, but the pair is not permitted", permitted.detail);

  const spec = (await assetPairs()).get(proposal.pair);
  if (!spec) return stop("Approved, but Kraken no longer lists this pair", `${proposal.pair} is not listed for spot trading, so no order was sent.`);

  const req = {
    spec,
    volume: proposal.size,
    limitPrice: proposal.limit_cents / 100,
    userref: proposal.userref ?? Math.floor(Date.now() / 1000) % 2_000_000_000,
    accountLabel: account.accountLabel,
  };

  const pre = await preflightOrder(req, account.key);
  if (!pre.ok) return stop("The venue's own check refused this order", `Nothing was sent. Kraken said: ${pre.detail}`);

  await record(proposal, "placing", Date.now(), `sending BUY ${proposal.size} ${proposal.pair} at ${(proposal.limit_cents / 100).toFixed(2)} to Kraken`);

  try {
    const placed = await placeSpotOrder(req, account.key);
    await supabaseAdmin
      .from("proposals")
      .update({ state: "placed", order_id: placed.txid, venue_order_id: placed.txid, error: null })
      .eq("id", proposal.id);
    const detail = `order ${placed.txid} accepted by Kraken: BUY ${proposal.size} ${proposal.pair} at ${(proposal.limit_cents / 100).toFixed(2)}`;
    await record(proposal, "placed", Date.now(), detail);
    return {
      state: "placed",
      headline: "Sent to Kraken",
      detail: `${detail}. It is a resting limit order until Kraken fills it — you do not own this yet. The most it can commit is $${((proposal.size * proposal.limit_cents) / 100).toFixed(2)}, which is exactly what it would cost.`,
      ...shape,
      liveCents,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : "the request to Kraken did not complete";
    await supabaseAdmin.from("proposals").update({ state: "unknown", error: detail }).eq("id", proposal.id);
    await record(proposal, "unknown", Date.now(), detail);
    return {
      state: "unknown",
      headline: "The outcome of this order is unknown",
      detail: `${detail}. This app will not claim a fill it cannot read — check your open orders on Kraken before doing anything else.`,
      ...shape,
      liveCents,
    };
  }
}
