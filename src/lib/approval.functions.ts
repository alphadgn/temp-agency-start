import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { capBreach, concentrationBreach, slippageAgainst, startOfUtcDay } from "@/domain/desk-run";
import { slippageBps, strategyRuleSchema, type StrategyRule } from "@/domain/strategy";
import { assetOf } from "@/domain/rule-check";
import { isHaltedWrite, isTradingHalted } from "@/domain/kill-switch";
import { EntryCheckRefused, guardFinalEntryCheck, withOrderDecisionLease } from "@/lib/order-decision.server";
import { DEFAULT_TAKER_RATE, feeForFill } from "@/domain/fees";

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
  | "cancelled"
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
  /** Set when the proposal came from a Playbook match: decided by the holder's mode like any proposal; the entry must still be Active. */
  playbook_entry_id?: string | null;
  pair: string | null;
  userref: number | null;
  /** "limit_post_only" when the rule asked for a maker entry; null = today's marketable limit. */
  entry_order?: string | null;
  cancel_after_ms?: number | null;
};

/** Which venue this proposal belongs to. Polymarket unless it says otherwise. */
function venueOf(p: ProposalRow): "polymarket" | "kraken" | "robinhood" {
  return p.venue === "kraken" ? "kraken" : p.venue === "robinhood" ? "robinhood" : "polymarket";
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
    | "cancelled"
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
          venueOf(proposal) !== "polymarket" ? null : proposal.outcome === "no" ? "no" : "yes",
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

/** The rule that produced this proposal: not rule zero. */
async function ruleForProposal(p: ProposalRow): Promise<StrategyRule | null> {
  if (!p.strategy_id) return null;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: strategy } = await supabaseAdmin
    .from("strategies")
    .select("params")
    .eq("id", p.strategy_id)
    .eq("user_id", p.user_id)
    // Only the armed strategy governs. A proposal from a strategy that has
    // since been disarmed has no rule left to be checked against.
    .eq("armed", true)
    .maybeSingle();
  return strategy ? ruleFor(strategy.params, p.rule_index) : null;
}

/** Live YES/NO cents for the proposal's own outcome, or null when unreadable. */
async function livePrice(p: ProposalRow): Promise<number | null> {
  if (venueOf(p) === "kraken") return krakenAskCents(p);
  if (venueOf(p) === "robinhood") return robinhoodAskCents(p);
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

/** What it costs to buy one unit at Robinhood right now, in cents. */
async function robinhoodAskCents(p: ProposalRow): Promise<number | null> {
  const symbol = p.symbol ?? p.pair;
  if (!symbol) return null;
  try {
    const { quoteFor } = await import("@/lib/robinhood.server");
    const q = await quoteFor(p.user_id, symbol);
    return q.ask === null ? null : q.ask * 100;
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
  const { data: others, error, count } = await supabaseAdmin
    .from("proposals")
    .select("id,state,decided_at,limit_cents,size,symbol,bucket", { count: "exact" })
    .eq("user_id", p.user_id)
    .eq("mode", "live");
  if (error || count === null || count > (others?.length ?? 0)) throw new EntryCheckRefused("Open order records could not be completely read. No order was sent.");
  // Resting size is committed capital even though it is not owned yet.
  const live = ["approved", "placing", "placed", "resting", "unknown"];
  const dayStart = startOfUtcDay(now);
  const rows = (others ?? []).filter((o) => live.includes(o.state) && o.id !== p.id);
  const spentRows = (others ?? []).filter((o) => [...live, "filled"].includes(o.state) && o.id !== p.id);
  return {
    openPositions: rows.length,
    spentTodayCents: spentRows
      .filter((o) => o.decided_at !== null && Date.parse(o.decided_at) >= dayStart)
      .reduce((s, o) => s + o.limit_cents * o.size, 0),
    symbolExposureCents: rows
      .filter((o) => o.symbol !== null && p.symbol !== null && assetOf(o.symbol) === assetOf(p.symbol))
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
  reason?: string,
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
    const { data: rejected } = await supabaseAdmin
      .from("proposals")
      .update({
        state: "rejected",
        decided_at: new Date(now).toISOString(),
        decided_via: via,
        ...(reason ? { error: `declined: ${reason}` } : {}),
      })
      .eq("id", proposal.id)
      .eq("state", "pending")
      .select("id");
    if (!rejected?.length) return { state: "already_decided", headline: "Already decided", detail: "Nothing was changed.", ...shapeOf(proposal), liveCents: null };
    await record(
      proposal,
      "rejected",
      now,
      (via === "app" ? "rejected by the holder in the app" : "rejected by the holder from the emailed link") +
        (reason ? `: ${reason}` : ""),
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
  .handler(async ({ data }): Promise<DecisionResult> => {
    const proposal = await loadByToken("reject_token_hash", data.token);
    return decideAndNotify(proposal, () => rejectCore(proposal, Date.now(), "link"));
  });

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
          "Nothing has been bought and nothing has been changed. A price that cannot be read is not a price to trade against: reload this page to try again.",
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
        detail: `It was ${proposal.limit_cents}c when this was proposed and it is ${liveCents.toFixed(1)}c now: ${slip.movedBps}bp against you, past your ${tolerance}bp tolerance. Nothing has been bought.`,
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

/**
 * The decision-time rule check. Spot runs the same evaluator as the desk
 * (rule-check.ts) on a fresh Kraken ticker and book; prediction markets
 * re-check outcome, shares and the edge against the live price. Liquidity and
 * volume on a prediction market were checked minutes earlier at proposal time
 * from Gamma and are not re-read here.
 */
async function decisionTimeRuleFailure(
  p: ProposalRow,
  rule: StrategyRule,
  liveCents: number,
  caps: { openPositions: number; spentTodayCents: number; symbolExposureCents: number; bucketExposureCents: number },
): Promise<string | null> {
  const venue = venueOf(p);
  if (venue === "kraken" || venue === "robinhood") {
    const { evaluateSpotRule, formatChecklist, governingSpotRule, spreadBpsOf, assetOf: asset } = await import("@/domain/rule-check");
    const sym = asset(p.symbol ?? p.pair ?? "");
    const governing = governingSpotRule([rule], sym);
    if (!governing) return `asset ${sym} is not the rule's ${rule.asset}`;
    const { spotLiquidityFor, spotRsiFor, pairForAsset } = await import("@/lib/kraken-board.server");
    const pairId = venue === "kraken" && p.pair ? p.pair : pairForAsset(sym, "USD");
    const { spotIndicatorsOf } = await import("@/domain/strategy");
    const [liq, rsiNow] = await Promise.all([spotLiquidityFor(pairId), spotRsiFor(pairId, spotIndicatorsOf(rule))]);
    const model = p.model_cents ?? null;
    const edge = model !== null && liveCents > 0 ? ((model - liveCents) / liveCents) * 100 : -Infinity;
    // Live Kraken: the account risk budget is re-read at decision time, this order excluded from "open".
    let risk: { equityUsd: number | null; freeCashUsd: number | null; openWorstUsd: number; stopPrice: number | null; feeRate: number } | undefined;
    // The stop this order will carry: the position row made with the proposal, else the rule's own stop.
    const { supabaseAdmin: posDb } = await import("@/integrations/supabase/client.server");
    const { data: plannedPos } = await posDb.from("positions").select("stop_price").eq("user_id", p.user_id).eq("proposal_id", p.id).maybeSingle();
    const plannedStop = plannedPos ? Number(plannedPos.stop_price) : undefined;
    if (venue === "kraken" && p.mode === "live") {
      const { DEFAULT_TAKER_RATE } = await import("@/domain/fees");
      const { loadKraken } = await import("@/lib/kraken-credentials.server");
      const { readKrakenBook } = await import("@/lib/kraken-book.server");
      const { openWorstCaseUsd } = await import("@/lib/risk-budget.server");
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const stored = await loadKraken(p.user_id);
      const book = stored?.key ? await readKrakenBook(stored.key).catch(() => null) : null;
      const { data: pos } = await supabaseAdmin.from("positions").select("stop_price").eq("user_id", p.user_id).eq("proposal_id", p.id).maybeSingle();
      const entry = p.limit_cents / 100;
      const stopPrice = pos && Number(pos.stop_price) > 0 ? Number(pos.stop_price) : rule.stop_loss_pct !== null ? entry * (1 - rule.stop_loss_pct / 100) : null;
      // The holder's own Kraken fee tier; the published estimate only when it cannot be read.
      const { holderTakerRate } = await import("@/lib/fee-tier.server");
      const feeRate = (await holderTakerRate(p.user_id, null, stored?.key ?? null).catch(() => ({ rate: DEFAULT_TAKER_RATE }))).rate;
      risk = {
        equityUsd: book?.ok ? book.totalUsd : null,
        freeCashUsd: book?.ok ? book.freeCashUsd : null,
        openWorstUsd: await openWorstCaseUsd(p.user_id, "kraken", "live", feeRate, p.id),
        stopPrice,
        feeRate,
      };
    }
    // A Playbook proposal: its entry is the Playbook setup, re-read now. Only an Active entry may place.
    let playbookEntry: { name: string; status: string } | null = null;
    if (p.playbook_entry_id) {
      const { data: pbe } = await posDb.from("playbook_entries").select("name,status").eq("id", p.playbook_entry_id).eq("user_id", p.user_id).maybeSingle();
      playbookEntry = pbe ? { name: pbe.name, status: pbe.status } : { name: "unknown entry", status: "missing" };
    }
    let cash = risk?.freeCashUsd ?? null;
    if (venue === "robinhood" && p.mode === "live") {
      const { holderBalance } = await import("@/lib/holder-balance.server");
      const snap = await holderBalance(p.user_id, "robinhood").catch(() => null);
      cash = snap?.complete ? snap.availableUsd : null;
    }
    try {
      const { loadEntryBook, blockFromBook } = await import("@/lib/entry-quality.server");
      const { strategyFamilyOf } = await import("@/domain/entry-quality");
      const book = await loadEntryBook(p.user_id);
      const strategyRow = p.strategy_id
        ? (await posDb.from("strategies").select("kind,name").eq("id", p.strategy_id).eq("user_id", p.user_id).maybeSingle()).data
        : null;
      const family = strategyFamilyOf(String(strategyRow?.kind ?? strategyRow?.name ?? "reentry"));
      const quality = blockFromBook(book, {
        holderId: p.user_id,
        family,
        asset: sym,
        direction: "long",
        longOnly: family !== "short",
        stakeUsd: (p.limit_cents * p.size) / 100,
        maxSymbolExposureUsd: rule.max_symbol_exposure_usd ?? null,
        availableCashUsd: cash,
        cashRequired: p.mode === "live",
      });
      if (quality) return quality;
    } catch {
      if (p.mode === "live") return "Open positions could not be read, so this entry is blocked.";
    }
    const ev = evaluateSpotRule(rule, {
      asset: sym,
      signals: await (await import("@/lib/signals.server")).readSignalsFor(rule, sym), nowMs: Date.now(),
      ...(playbookEntry ? { playbookEntry } : {}),
      edgePoints: edge,
      calibratedPmPoints: 6,
      costUsd: (p.limit_cents * p.size) / 100,
      volume: p.size,
      spreadBps: liq ? spreadBpsOf(liq.bid, liq.ask) : null,
      volume24hUsd: liq?.volume24hQuote ?? null,
      depthUsd: liq?.depthQuote ?? null,
      openPositions: caps.openPositions,
      spentTodayCents: caps.spentTodayCents,
      symbolExposureCents: caps.symbolExposureCents,
      bucketExposureCents: caps.bucketExposureCents,
      rsi: rsiNow,
      ...(plannedStop !== undefined ? { stopPrice: plannedStop } : {}),
      risk,
    });
    return ev.pass ? null : `${ev.firstFail?.field}: ${formatChecklist(p.rule_index ?? 0, ev.checks)}`;
  }
  if (rule.outcome !== "auto" && p.outcome !== rule.outcome) return `outcome ${p.outcome} is not the rule's ${rule.outcome}`;
  if (p.size > rule.max_shares) return `max_shares: ${p.size} shares is over the rule's ${rule.max_shares}`;
  if (p.model_cents !== null) {
    const modelForOutcome = p.outcome === "no" ? 100 - p.model_cents : p.model_cents;
    const edge = modelForOutcome - liveCents;
    if (edge < rule.edge_floor_points) {
      return `edge_floor_points: edge ${edge.toFixed(1)}pt at the live ${liveCents.toFixed(1)}c is under the ${rule.edge_floor_points}pt floor`;
    }
  }
  return null;
}

async function confirmCore(proposal: ProposalRow | null, now: number, via: "link" | "app" | "auto"): Promise<DecisionResult> {
  if (!proposal) return confirmLeased(proposal, now, via, async () => {});
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const rpc = async (name: "claim_order_decision" | "refresh_order_decision", token: string) => {
    const { data, error } = await db.rpc(name, { p_user_id: proposal.user_id, p_token: token });
    if (error) throw new EntryCheckRefused("Account order lock could not be read. No order was sent.");
    return data === true;
  };
  try {
    return await withOrderDecisionLease({
      claim: (token) => rpc("claim_order_decision", token),
      refresh: (token) => rpc("refresh_order_decision", token),
      release: async (token) => { await db.rpc("release_order_decision", { p_user_id: proposal.user_id, p_token: token }); },
    }, () => ({ state: "already_decided", headline: "Another order is being checked", detail: "This proposal stays waiting. No order was sent.", ...shapeOf(proposal), liveCents: null }),
    (assertLease) => confirmLeased(proposal, now, via, assertLease));
  } catch (err) {
    if (!(err instanceof EntryCheckRefused)) throw err;
    return { state: "already_decided", headline: "Order check unavailable", detail: err.message, ...shapeOf(proposal), liveCents: null };
  }
}

async function confirmLeased(
  proposal: ProposalRow | null,
  now: number,
  via: "link" | "app" | "auto",
  assertLease: () => Promise<void>,
): Promise<DecisionResult> {
  {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { isRunning } = await import("@/lib/trading-state.server");
    if (!proposal) {
      return {
        state: "unknown_token",
        headline: "This proposal is not recognised",
        detail: "No proposal matches. Nothing was changed.",
        ...blank,
      };
    }
    const shape = shapeOf(proposal);
    const { LIVE_ROUTE_ACTIVE } = await import("@/domain/live-route");
    if (!LIVE_ROUTE_ACTIVE) return { state: "already_decided", headline: "Live trading is inactive", detail: "No order was sent.", ...shape, liveCents: null };
    const { holderEntryProblem } = await import("@/lib/holder-policy.server");
    const eligibility = await holderEntryProblem(proposal.user_id, "live");
    if (eligibility) return { state: "already_decided", headline: "Live eligibility blocked", detail: eligibility, ...shape, liveCents: null };

    // GUARD: a PAPER proposal can never reach a venue order API.
    if ((proposal as { mode?: string }).mode !== "live") {
      return {
        state: "already_decided",
        headline: "PAPER proposals are never sent to a venue",
        detail: "This is a PAPER trade. Nothing was sent to any real account.",
        ...shape,
        liveCents: null,
      };
    }

    // The operator's app-wide pause, read now. Live placement stops for everyone.
    {
      const { killSwitchActive } = await import("@/lib/admin.server");
      const { killSwitchRefusal } = await import("@/domain/admin");
      const refusal = killSwitchRefusal(await killSwitchActive(), "live");
      if (refusal) {
        return {
          state: "already_decided",
          headline: "Live trading is paused app-wide",
          detail: `${refusal} Nothing was sent. The proposal stays waiting.`,
          ...shape,
          liveCents: null,
        };
      }
    }

    // The kill switch, read now: a pause lands even between two orders.
    if (!(await isRunning(proposal.user_id))) {
      return {
        state: "already_decided",
        headline: "Trading is paused or stopped",
        detail: "Nothing was sent. Resume trading to place orders again.",
        ...shape,
        liveCents: null,
      };
    }

    // The saved Agency Settings, read now on every decision: a team role that
    // does not trade never places, and the server only decides by itself while
    // Automatic (autonomous authority) is on.
    {
      const { loadRosterPlan } = await import("@/lib/agency-plan.server");
      const { effectiveRole } = await import("@/domain/plan");
      const plan = await loadRosterPlan(proposal.user_id);
      const role = effectiveRole(plan, proposal.temp_id);
      if (!role.trades) {
        return {
          state: "already_decided",
          headline: "This TEMP's role does not place orders",
          detail: `Nothing was sent: ${role.reason}. Change its role on Agency Settings to let it trade.`,
          ...shape,
          liveCents: null,
        };
      }
      if (via === "auto") {
        const { readTradingControl } = await import("@/lib/trading-state.server");
        if (!(await readTradingControl(proposal.user_id)).automatic) {
          return {
            state: "already_decided",
            headline: "Waiting for your approval",
            detail: "Automatic is off (countersign), so the server did not decide this. It waits for you.",
            ...shape,
            liveCents: null,
          };
        }
      }
    }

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
        `proposed at ${proposal.limit_cents}c, now ${liveCents.toFixed(1)}c: ${slip.movedBps}bp against a ${tolerance}bp tolerance`,
      );
      return {
        state: "stale_price",
        headline: "The terms changed",
        detail: `It was ${proposal.limit_cents}c when this was proposed and it is ${liveCents.toFixed(1)}c now: ${slip.movedBps}bp against you, past your ${tolerance}bp tolerance. Nothing was bought at terms you did not agree to.`,
        ...shape,
        liveCents,
      };
    }

    /* Only the armed strategy may place: no rule, no order. */
    if (!rule) {
      const why = "the strategy that proposed this is no longer the armed one, so no rule governs it";
      await supabaseAdmin
        .from("proposals")
        .update({ state: "cap_refused", decided_at: new Date(now).toISOString(), decided_via: via, error: why })
        .eq("id", proposal.id)
        .eq("state", "pending");
      await record(proposal, "cap_refused", now, why);
      return { state: "cap_refused", headline: "No armed strategy governs this", detail: `Nothing was bought: ${why}.`, ...shape, liveCents };
    }

    /* Every rule field, re-checked at decision time with fresh venue figures. */
    {
      const caps = await capsFor(proposal, now);
      const failed = await decisionTimeRuleFailure(proposal, rule, liveCents, caps);
      if (failed) {
        await supabaseAdmin
          .from("proposals")
          .update({ state: "cap_refused", decided_at: new Date(now).toISOString(), decided_via: via, error: failed })
          .eq("id", proposal.id)
          .eq("state", "pending");
        await record(proposal, "cap_refused", now, failed);
        return { state: "cap_refused", headline: "A strategy rule refused this order", detail: `${failed}. Nothing was bought.`, ...shape, liveCents };
      }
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
     * The money check, against the venue's own balance. Money already promised
     * to this holder's resting orders is not available a second time, and a
     * balance that cannot be read funds nothing.
     */
    const { readVenueFunds, checkVenueFunds } = await import("@/lib/funds.server");
    const funds = await readVenueFunds(supabaseAdmin, proposal.user_id, venueOf(proposal), proposal.id);
    const costCents = proposal.limit_cents * proposal.size;
    const feeRateForFunds =
      venueOf(proposal) === "kraken" && proposal.mode === "live"
        ? (await (await import("@/lib/fee-tier.server")).holderTakerRate(proposal.user_id).catch(() => ({ rate: DEFAULT_TAKER_RATE }))).rate
        : DEFAULT_TAKER_RATE;
    const estimatedFeeCents = feeForFill({
      venue: venueOf(proposal),
      size: proposal.size,
      priceCents: proposal.limit_cents,
      rate: feeRateForFunds,
    });
    const requiredCents = Math.round(costCents + estimatedFeeCents);
    const short = checkVenueFunds(funds, requiredCents);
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

    /* Centralized 15-Step Safety Gate: enforces unified sizing, risk, drawdown, and suspensions. */
    {
      const { runSafetyGateForOrder } = await import("@/lib/safety-gate.server");
      const gateProvider = venueOf(proposal);
      const gateStakeUsd = Math.round(costCents) / 100;
      const gatePriceUsd = proposal.limit_cents / 100;
      const { verdict } = await runSafetyGateForOrder({
        userId: proposal.user_id,
        proposalId: proposal.id,
        tempId: proposal.temp_id,
        environment: proposal.mode === "live" ? "live" : "paper",
        provider: gateProvider,
        symbol: proposal.symbol ?? proposal.pair ?? proposal.question,
        side: "buy",
        qty: proposal.size,
        priceUsd: gatePriceUsd > 0 ? gatePriceUsd : 1,
        stakeUsd: gateStakeUsd,
        dryRun: false,
        preflightOk: true,
        preflightDetail: `Re-price and venue funding cleared at ${liveCents.toFixed(1)}c`,
        decidedBy: via === "auto" ? "auto" : "holder",
        authoritySatisfied: true,
        authorityDetail:
          via === "auto"
            ? "Automatic autonomous authority verified"
            : `Explicit holder approval (${via})`,
      });
      if (!verdict.passed) {
        const reason = verdict.rejectionReason ?? "Blocked by the 15-Step Safety Gate";
        await supabaseAdmin
          .from("proposals")
          .update({
            state: "cap_refused",
            decided_at: new Date(now).toISOString(),
            decided_via: via,
            error: reason,
          })
          .eq("id", proposal.id)
          .eq("state", "pending");
        await record(proposal, "cap_refused", now, reason);
        return {
          state: "cap_refused",
          headline: "Safety Gate refused this order",
          detail: `${reason}. Nothing was bought.`,
          ...shape,
          liveCents,
        };
      }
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
      via === "auto"
        ? `placed automatically: the server cleared the re-price, caps and funds at ${liveCents.toFixed(1)}c with no click`
        : `approved by the holder ${via === "app" ? "in the app" : "from the emailed link"} at ${liveCents.toFixed(1)}c`,
    );

    // A resting order is money that cannot fund a second order: it is counted
    // as promised from the moment it is approved until it fills or dies.


    /* The gates, all of them, before the key is ever read. */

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

    const beforeSend = () => guardFinalEntryCheck(async () => {
      await assertLease();
      const currentEligibility = await holderEntryProblem(proposal.user_id, "live");
      if (currentEligibility) throw new EntryCheckRefused(currentEligibility);
      const freshRule = await ruleForProposal(proposal);
      if (!freshRule) throw new EntryCheckRefused("The armed strategy changed. No order was sent.");
      const quote = await livePrice(proposal);
      if (quote === null || slippageAgainst(proposal.limit_cents, quote, slippageBps(freshRule)).breached) {
        throw new EntryCheckRefused("The final venue quote is unavailable or outside your slippage limit. No order was sent.");
      }
      const currentCaps = await capsFor(proposal, Date.now());
      const ruleFailure = await decisionTimeRuleFailure(proposal, freshRule, quote, currentCaps);
      const capFailure = capBreach({ rule: freshRule, costCents, openPositions: currentCaps.openPositions, spentTodayCents: currentCaps.spentTodayCents });
      const currentFunds = await readVenueFunds(supabaseAdmin, proposal.user_id, venueOf(proposal), proposal.id);
      const fundsFailure = checkVenueFunds(currentFunds, requiredCents);
      if (ruleFailure || capFailure || fundsFailure) throw new EntryCheckRefused(ruleFailure ?? capFailure?.detail ?? fundsFailure?.detail ?? "Risk check refused the order");
      const { runSafetyGateForOrder } = await import("@/lib/safety-gate.server");
      const { verdict } = await runSafetyGateForOrder({
        userId: proposal.user_id, proposalId: proposal.id, tempId: proposal.temp_id, environment: "live",
        provider: venueOf(proposal), symbol: proposal.symbol ?? proposal.pair ?? proposal.question,
        side: "buy", qty: proposal.size, priceUsd: proposal.limit_cents / 100, stakeUsd: costCents / 100,
        dryRun: false, decidedBy: via === "auto" ? "auto" : "holder", authoritySatisfied: via !== "auto" || (await (await import("@/lib/trading-state.server")).readTradingControl(proposal.user_id)).automatic,
        preflightOk: true, preflightDetail: "Final quote, account risk and funds rechecked before send",
      });
      if (!verdict.passed) throw new EntryCheckRefused(verdict.rejectionReason ?? "Final safety check refused the order");
      await assertLease();
      await switchGate(proposal.user_id)();
    });

    if (!(await isRunning(proposal.user_id))) {
      return stop(
        "Approved, but trading was paused",
        "Trading was paused or stopped before the order left, so no order was sent.",
      );
    }
    if (venueOf(proposal) === "kraken") {
      return placeKrakenOrder(proposal, shape, liveCents, stop, beforeSend);
    }
    if (venueOf(proposal) === "robinhood") {
      return placeRobinhoodOrder(proposal, shape, liveCents, stop, beforeSend);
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
        beforeSend,
      });
    } catch (err) {
      if (err instanceof EntryCheckRefused) return stop("Final order check refused", err.message);
      if (isTradingHalted(err)) {
        return stop("Approved, but trading was paused", "Trading was paused or stopped before the order left, so no order was sent.");
      }
      result = {
        kind: "unknown",
        detail: "the request to the venue did not complete and its outcome cannot be read",
      };
    }

    if (result.kind === "placed") {
      const placedWrite = await supabaseAdmin
        .from("proposals")
        .update({ state: "placed", order_id: result.orderId, error: null })
        .eq("id", proposal.id);
      if (isHaltedWrite(placedWrite.error)) {
        return haltedInFlight(proposal, "polymarket", result.orderId, async () => {
          const { cancelOrder } = await import("@/lib/clob.server");
          const out = await cancelOrder({ creds: stored.creds, address: stored.funderAddress ?? stored.address, orderId: result.orderId });
          if (!out.ok) throw new Error(out.detail);
        }, shape, liveCents);
      }
      const detail = `order ${result.orderId} accepted by the venue: BUY ${result.shares} ${proposal.outcome.toUpperCase()} at ${result.priceCents}c`;
      await record(proposal, "placed", Date.now(), detail);
      // An accepted GTC order is not a fill. The position is written when the
      // venue says shares actually filled, and not one moment earlier.

      return {
        state: "placed",
        headline: "Sent to the venue",
        detail: `${detail}. It is a resting limit order until the venue fills it: you do not own these shares yet. The most it can commit is $${((result.shares * result.priceCents) / 100).toFixed(2)}, which is exactly what it would cost.`,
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
      detail: `${result.detail}. This app will not claim a fill it cannot read: check your open orders on Polymarket before doing anything else.`,
      ...shape,
      liveCents,
    };
  }
}

export const confirmProposal = createServerFn({ method: "POST" })
  .inputValidator(tokenInput)
  .handler(async ({ data }): Promise<DecisionResult> => {
    const proposal = await loadByToken("approve_token_hash", data.token);
    return decideAndNotify(proposal, () => confirmCore(proposal, Date.now(), "link"));
  });


/* ------------------------------------------------------------------ in app */

/**
 * The same decision, made in the app instead of the mailbox. It runs exactly
 * the same review, re-price, cap and supervisor path as the emailed link: the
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
  .handler(async ({ data, context }): Promise<DecisionResult> => {
    const proposal = await loadOwn(data.id, context.userId);
    return decideAndNotify(proposal, () => confirmCore(proposal, Date.now(), "app"));
  });

export const rejectOwnProposal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ id: z.string().uuid(), reason: z.string().trim().max(200).optional() }).parse(data),
  )
  .handler(async ({ data, context }): Promise<DecisionResult> => {
    const proposal = await loadOwn(data.id, context.userId);
    return decideAndNotify(proposal, () => rejectCore(proposal, Date.now(), "app", data.reason || undefined));
  });


/** The kill switch's last-moment gate, loaded server-side when the send function calls it. */
function switchGate(userId: string): () => Promise<void> {
  return async () => {
    const { switchGate: gate } = await import("@/lib/trading-state.server");
    await gate(userId)();
  };
}

/**
 * The venue accepted an order in the same instant the switch flipped, and the
 * database guard refused to record it as placed. Cancel it at once and keep
 * the order id on the row so the record and any later Stop can find it.
 */
async function haltedInFlight(
  proposal: ProposalRow,
  venue: "kraken" | "polymarket",
  orderId: string,
  cancel: () => Promise<void>,
  shape: ReturnType<typeof shapeOf>,
  liveCents: number,
): Promise<DecisionResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  let cancelled = false;
  try {
    await cancel();
    cancelled = true;
  } catch {
    cancelled = false;
  }
  const name = venue === "kraken" ? "Kraken" : "Polymarket";
  const detail = cancelled
    ? `${name} accepted order ${orderId} as the switch flipped; it was cancelled at once.`
    : `${name} accepted order ${orderId} as the switch flipped and the cancel did not confirm: check open orders on ${name}.`;
  await supabaseAdmin
    .from("proposals")
    .update({ state: cancelled ? "cancelled" : "unknown", order_id: orderId, venue_order_id: orderId, error: detail })
    .eq("id", proposal.id);
  await record(proposal, cancelled ? "cancelled" : "unknown", Date.now(), detail);
  return { state: cancelled ? "cancelled" : "unknown", headline: "Trading was stopped while the order was in flight", detail, ...shape, liveCents };
}

/* ------------------------------------------------------------------ Kraken */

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
  beforeSend: () => Promise<void>,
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
    // Post-only only when the desk wrote it on the proposal (rule entry_order_type); absent = today's order.
    postOnly: proposal.entry_order === "limit_post_only",
  };

  // Persist the app reference before AddOrder: a timeout must still be discoverable.
  if (proposal.userref === null) {
    const saved = await supabaseAdmin.from("proposals").update({ userref: req.userref }).eq("user_id", proposal.user_id).eq("id", proposal.id);
    if (saved.error) return stop("Order reference could not be saved", "No order was sent because its recovery reference could not be saved.");
  }

  const pre = await preflightOrder(req, account.key);
  if (!pre.ok) return stop("The venue's own check refused this order", `Nothing was sent. Kraken said: ${pre.detail}`);

  await record(proposal, "placing", Date.now(), `sending BUY ${proposal.size} ${proposal.pair} at ${(proposal.limit_cents / 100).toFixed(2)} to Kraken`);

  try {
    // Kill switch: re-read inside placeSpotOrder, after the pre-check and immediately before AddOrder.
    const placed = await placeSpotOrder(req, account.key, beforeSend);
    const placedWrite = await supabaseAdmin
      .from("proposals")
      .update({
        state: "placed", order_id: placed.txid, venue_order_id: placed.txid, error: null,
        ...(proposal.entry_order === "limit_post_only" && proposal.cancel_after_ms ? { cancel_after_at: new Date(Date.now() + proposal.cancel_after_ms).toISOString() } : {}),
      })
      .eq("id", proposal.id);
    if (isHaltedWrite(placedWrite.error)) {
      const key = account.key;
      return haltedInFlight(proposal, "kraken", placed.txid, async () => {
        const { cancelOrderById } = await import("@/lib/kraken.server");
        await cancelOrderById(placed.txid, key);
      }, shape, liveCents);
    }
    const detail = `order ${placed.txid} accepted by Kraken: BUY ${proposal.size} ${proposal.pair} at ${(proposal.limit_cents / 100).toFixed(2)}`;
    await record(proposal, "placed", Date.now(), detail);
    // A marketable limit can fill at once: record any fill Kraken already reports.
    try {
      const { captureKrakenFills } = await import("@/lib/kraken-fills.server");
      await captureKrakenFills({ userId: proposal.user_id, tempId: proposal.temp_id, txid: placed.txid, key: account.key });
    } catch {
      // Reconciliation reads the order again and records the fill then.
    }
    return {
      state: "placed",
      headline: "Sent to Kraken",
      detail: `${detail}. It is a resting limit order until Kraken fills it: you do not own this yet. The most it can commit is $${((proposal.size * proposal.limit_cents) / 100).toFixed(2)}, which is exactly what it would cost.`,
      ...shape,
      liveCents,
    };
  } catch (err) {
    if (err instanceof EntryCheckRefused) return stop("Final order check refused", err.message);
    if (isTradingHalted(err)) {
      return stop("Approved, but trading was paused", "Trading was paused or stopped after Kraken's pre-check and before AddOrder, so no order was sent.");
    }
    const detail = err instanceof Error ? err.message : "the request to Kraken did not complete";
    await supabaseAdmin.from("proposals").update({ state: "unknown", error: detail }).eq("id", proposal.id);
    await record(proposal, "unknown", Date.now(), detail);
    return {
      state: "unknown",
      headline: "The outcome of this order is unknown",
      detail: `${detail}. This app will not claim a fill it cannot read: check your open orders on Kraken before doing anything else.`,
      ...shape,
      liveCents,
    };
  }
}


/**
 * Robinhood: same gates as Kraken (they ran in confirmCore before this), then
 * a buy-only limit GTC with the proposal id as client_order_id so a retry is
 * never a second order. Fills come only from the executions Robinhood reports.
 */
async function placeRobinhoodOrder(
  proposal: ProposalRow,
  shape: ReturnType<typeof shapeOf>,
  liveCents: number,
  stop: (headline: string, detail: string) => Promise<DecisionResult>,
  beforeSend: () => Promise<void>,
): Promise<DecisionResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { loadRobinhood } = await import("@/lib/robinhood-credentials.server");
  const { placeLimitBuy } = await import("@/lib/robinhood-api.server");
  const { captureRobinhoodFills } = await import("@/lib/robinhood.server");
  const { executeRobinhoodProposal } = await import("@/lib/robinhood-execute.server");
  const out = await executeRobinhoodProposal(proposal, {
    loadAccount: loadRobinhood,
    placeLimitBuy,
    captureFills: captureRobinhoodFills,
    beforeSend,
    cancelOrder: async (key, orderId) => {
      const { cancelOrder } = await import("@/lib/robinhood-api.server");
      await cancelOrder(key, orderId);
    },
    markPlaced: async (id, orderId) => {
      const w = await supabaseAdmin.from("proposals").update({ state: "placed", order_id: orderId, venue_order_id: orderId, error: null }).eq("id", id);
      if (w.error) throw new Error(w.error.message);
    },
    markUnknown: async (id, detail) => {
      await supabaseAdmin.from("proposals").update({ state: "unknown", error: detail }).eq("id", id);
    },
    record: (type, detail) => record(proposal, type, Date.now(), detail),
  });
  if (out.kind === "stopped") return stop(out.headline, out.detail);
  if (out.kind === "halted") {
    await supabaseAdmin.from("proposals").update({ state: "cancelled", order_id: out.orderId, venue_order_id: out.orderId, error: out.detail }).eq("id", proposal.id);
    await record(proposal, "cancelled", Date.now(), out.detail);
    return { state: "cancelled", headline: out.headline, detail: out.detail, ...shape, liveCents };
  }
  if (out.kind === "placed") {
    return {
      state: "placed",
      headline: "Sent to Robinhood",
      detail: `${out.detail}. It is a resting limit order until Robinhood fills it: you do not own this yet.`,
      ...shape,
      liveCents,
    };
  }
  return {
    state: "unknown",
    headline: "The outcome of this order is unknown",
    detail: `${out.detail}. Check your open orders on Robinhood before doing anything else.`,
    ...shape,
    liveCents,
  };
}

/* -------------------------------------------------------------- automatic */

/**
 * Automatic mode. The server takes the decision step itself, through exactly
 * the same confirmCore: re-price and slippage, caps, concentration, live
 * funds, allowlist and the venue preflight. Only the human click is gone.
 */
export const autoDecide = createServerOnlyFn(async (proposalId: string, userId: string): Promise<DecisionResult> => {
  const proposal = await loadOwn(proposalId, userId);
  return decideAndNotify(proposal, () => confirmCore(proposal, Date.now(), "auto"));
});

/** Claims once across workers; a failed send is recorded, never retried or allowed to block an order. */
async function decideAndNotify(proposal: ProposalRow | null, decide: () => Promise<DecisionResult>): Promise<DecisionResult> {
  const result = await decide();
  if (!proposal || !["rejected", "approved", "placed", "resting", "failed", "unknown", "stale_price", "cap_refused", "expired"].includes(result.state)) return result;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: profile } = await supabaseAdmin.from("profiles").select("approval_email,automatic_notices").eq("id", proposal.user_id).maybeSingle();
    if (!profile?.automatic_notices || !profile.approval_email) return result;
    const { data: claimed, error: claimError } = await supabaseAdmin.from("proposals")
      .update({ decision_notice_claimed_at: new Date().toISOString() })
      .eq("id", proposal.id).eq("user_id", proposal.user_id).is("decision_notice_claimed_at", null)
      .neq("state", "pending").select("id");
    if (claimError) throw new Error("notice claim failed");
    if (!claimed?.length) return result;
    const venue = venueOf(proposal);
    const where = proposal.pair ?? proposal.question;
    const limit = venue === "polymarket" ? `${proposal.limit_cents}c` : `$${(proposal.limit_cents / 100).toFixed(2)}`;
    const outcome = result.state === "rejected" ? "Declined" : ["placed", "resting"].includes(result.state) ? "Approved and placed / resting" : result.state === "approved" ? "Approved, not placed" : "Refused";
    const text = `${outcome}: ${result.headline}\n${result.detail}\n\nTEMP #${proposal.temp_id}\n${venue}: ${where}\nSize: ${proposal.size}\nLimit: ${limit}\n\nMy Desk → Proposals: https://tempagency.wtf/dashboard#proposals`;
    const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const { sendMail } = await import("@/lib/mail.server");
    const id = await sendMail({ to: profile.approval_email, kind: "decision", subject: `TEMP Agency: ${outcome}`, text, html: `<p>${esc(text).replace(/\n/g, "<br/>")}</p>` });
    await supabaseAdmin.from("proposals").update({ decision_notice_message_id: id }).eq("id", proposal.id).eq("user_id", proposal.user_id);
  } catch {
    // A notice failure is recorded, never thrown: the decision already stands.
    try {
      const { logSystemEvent } = await import("@/lib/admin.server");
      await logSystemEvent("mail:decision", false, "Decision notice could not be completed");
    } catch { /* recording failed too; the decision still stands */ }
  }
  return result;
}

/** A read, not a decision: what the reject page shows before the holder clicks. */
export const reviewRejection = createServerFn({ method: "GET" })
  .inputValidator(tokenInput)
  .handler(async ({ data }): Promise<ReviewResult> => {
    const { rejectLinkStatus } = await import("@/domain/decision-link");
    const proposal = await loadByToken("reject_token_hash", data.token);
    const status = rejectLinkStatus(proposal);
    if (!proposal || status === "unknown_token") {
      return { state: "unknown_token", headline: "This proposal is not recognised", detail: "No proposal matches. Nothing was changed.", confirmable: false, ...blank };
    }
    if (status === "already_decided") {
      return {
        state: "already_decided",
        headline: `This proposal is already ${proposal.state.replace("_", " ")}`,
        detail: "A proposal is decided once. Nothing was changed.",
        confirmable: false,
        ...shapeOf(proposal),
        liveCents: null,
      };
    }
    return {
      state: "approved",
      headline: "Reject this proposal?",
      detail: "Nothing has been changed yet. Rejecting closes this proposal for good and buys nothing.",
      confirmable: true,
      ...shapeOf(proposal),
      liveCents: null,
    };
  });
