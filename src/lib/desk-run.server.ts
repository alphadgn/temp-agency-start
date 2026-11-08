
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { EmploymentEvent, Desk, DeskRunEvent } from "@/domain/events";
import { foldRoster } from "@/domain/roster";
import { foldCareer } from "@/domain/career";
import { foldFinancial } from "@/domain/financial";
import { checkVenueFunds, readVenueFunds } from "@/lib/funds.server";
import { rankReaches } from "@/domain/desks";
import { contextFor, edgeFloorFor, intentFrom, ownerMandateContext, tradableAssessment, workingDesk } from "@/domain/desk";
import { adjudicate, parseIntent } from "@/domain/supervisor";
import { assetOf, type SpotBudget } from "@/domain/rule-check";
import { effectiveEdgeFloor, matchRule, strategyRuleSchema, type MarketFacts, type StrategyMode, type StrategyRule } from "@/domain/strategy";
import {
  bucketLabel,
  capBreach,
  concentrationBreach,
  sizeShares,
  startOfUtcDay,
} from "@/domain/desk-run";
import type { Assessment } from "@/domain/pricing";
import type { PriceableMarket } from "@/domain/board";
import { readPullbackParams, strategyKindOf } from "@/domain/pullback";
import { readHedgeParams } from "@/domain/hedge-point";
import { readShortParams } from "@/domain/short";

/**
 * The desk run. The holder's button and the cron both call this. With
 * Automatic on, every proposal is decided by the server via
 * autoDecide/confirmCore; with it off, every proposal waits for the holder.
 *
 * Every market that clears the effective floor is turned into a typed intent
 * and passed through the same `parseIntent` and `adjudicate` the rest of the
 * app uses. A refusal, a stand-aside and a suppressed duplicate are all
 * written to the record; none of them is a silent skip.
 */

export interface DeskRunOutcome {
  readonly proposed: number;
  readonly refused: number;
  readonly stoodAside: number;
  readonly suppressed: number;
  readonly capRefused: number;
  readonly tooSmall: number;
  readonly concentrationSkipped: number;
  readonly bookSizeSource: string;
  readonly notes: readonly string[];
}

function factsFor(m: PriceableMarket): MarketFacts {
  const q = m.question;
  return {
    symbol: q.symbol,
    direction:
      q.kind === "terminal"
        ? q.direction
        : q.kind === "barrier"
          ? q.towards === "up"
            ? "above"
            : "below"
          : null,
    daysToExpiry: m.assessment.tYears * 365,
    liquidityUsd: m.liquidityUsd,
    volume24hUsd: m.volume24hUsd,
    spreadCents: m.book.spreadCents,
    depthUsd: m.book.depthUsd,
  };
}

const SIX_HOURS = 6 * 60 * 60 * 1000;

function rulesOf(params: unknown): StrategyRule[] {
  const rows = (params as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(rows)) return [];
  const out: StrategyRule[] = [];
  for (const row of rows) {
    const parsed = strategyRuleSchema.safeParse(row);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

function rosterHas(roster: readonly { tempId: number }[], tempId: number): boolean {
  return roster.some((r) => r.tempId === tempId);
}

/** The Ask policy's notice: in the app (the run record) and by email when notices are on. */
async function sendNeedsInfoNotice(userId: string, tempId: number): Promise<void> {
  try {
    if (!process.env["RESEND_API_KEY"]) return;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("approval_email,automatic_notices")
      .eq("id", userId)
      .maybeSingle();
    if (!profile?.approval_email || profile.automatic_notices === false) return;
    const { sendMail } = await import("@/lib/mail.server");
    const text = [
      `TEMP Agency: TEMP #${tempId} needs information.`,
      "",
      "It has gone two runs without a trade it could propose. Your info policy is Ask, so it stays at the desk and does not leave to research.",
      "Change the policy on Agency Settings if you want it to research on its own once its book is flat.",
    ].join("\n");
    await sendMail({
      kind: "needs_info",
      to: profile.approval_email,
      subject: `TEMP #${tempId} needs information`,
      text,
      html: `<div style="font-family:monospace;border:2px solid #222834;padding:20px;max-width:600px">${text.replace(/\n/g, "<br/>")}</div>`,
    });
  } catch (e) {
    console.error("[needs-info] notice not sent:", e instanceof Error ? e.message : e);
  }
}

export type VenueChoice = "polymarket" | "kraken" | "robinhood" | "both";

export interface RunDeskInput {
  readonly supabase: SupabaseClient<Database>;
  readonly userId: string;
  readonly mode: StrategyMode;
  readonly now: number;
  readonly origin: string;
  /** Which book the holder wants worked. They switch this whenever they like. */
  readonly venue?: VenueChoice;
  /** A scheduled run works only this holder's active TEMP posting. */
  readonly tempId?: number;
  /** Operator verification only: run in PAPER whatever the profile says. It can only downgrade live to paper. */
  readonly forcePaper?: true;
  /**
   * The per-minute Hedge Point tick: the same run with every gate, limited to
   * the Hedge Point pass. No research step, no needs-info notice, and a run
   * record only when an entry was made or a confirmed signal was refused.
   */
  readonly tick?: "hedge";
}

/**
 * One desk run. The holder's button and the schedule call exactly this, with
 * exactly the same checks: it may propose, and it can never place an order.
 */
export async function runDeskFor(input: RunDeskInput): Promise<DeskRunOutcome> {
    const { supabase, userId, mode } = input;
    const now = input.now;
    const venueChoice: VenueChoice = input.venue ?? "both";
    const notes: string[] = [];


    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("approval_email,live_enabled")
      .eq("id", userId)
      .maybeSingle();
    if (profileError) throw new Error(profileError.message);
    const approvalEmail = profile?.approval_email ?? null;
    // PAPER is the default. Real funds only once the holder has opted in;
    // every other live gate below still applies on top of this one.
    const execution: "paper" | "live" = input.forcePaper !== true && profile?.live_enabled === true ? "live" : "paper";
    // Polymarket has no paper path yet, so with live off it is not worked at all.
    const spotOnly = venueChoice === "kraken" || venueChoice === "robinhood";
    const workPolymarket = !spotOnly && execution === "live";
    const workKraken = venueChoice !== "polymarket";
    if (!spotOnly && execution === "paper") {
      notes.push(
        "PAPER: live trading is off and the prediction market has no paper path yet, so no Polymarket order was proposed.",
      );
    }
    if (execution === "live") {
      const { killSwitchActive } = await import("@/lib/admin.server");
      const { killSwitchRefusal } = await import("@/domain/admin");
      const refusal = killSwitchRefusal(await killSwitchActive(), execution);
      if (refusal) {
        return {
          proposed: 0, refused: 0, stoodAside: 0, suppressed: 0, capRefused: 0, tooSmall: 0,
          concentrationSkipped: 0,
          bookSizeSource: "live placement paused app-wide",
          notes: [`${refusal} The desk did not run on the live book.`],
        };
      }
    }
    const { readTradingControl, isRunning } = await import("@/lib/trading-state.server");
    const control = await readTradingControl(userId);
    if (control.state !== "running") {
      return {
        proposed: 0, refused: 0, stoodAside: 0, suppressed: 0, capRefused: 0, tooSmall: 0,
        concentrationSkipped: 0,
        bookSizeSource: `trading is ${control.state}`,
        notes: [`Trading is ${control.state}, so the desk did not run.`],
      };
    }
    const automatic = control.automatic;
    const { autoDecide } = await import("@/lib/approval.functions");
    // Approval emails only when a human decides. With Automatic on, a notice
    // goes out after the outcome instead. Without a mail sender, proposals
    // still wait in the app.
    const { prefsFor } = await import("@/lib/notify.server");
    const prefs = await prefsFor(userId);
    const emailing = !automatic && prefs.proposalsEmail && Boolean(process.env["RESEND_API_KEY"]) && Boolean(approvalEmail);

    let { data: strategyRows, error: strategyError } = await supabase
      .from("strategies")
      .select("id,name,params,kind")
      .eq("user_id", userId)
      .eq("armed", true)
      .eq("mode", mode);
    if (strategyError) throw new Error(strategyError.message);
    // Explicit per-TEMP paper choices are frozen snapshots, never live arming.
    let chosenPaperId: string | null = null;
    if (execution === "paper" && input.tempId !== undefined) {
      const { data: posting, error: choiceError } = await supabase.from("assignments").select("paper_strategy_id,paper_strategy_snapshot")
        .eq("user_id", userId).eq("temp_id", input.tempId).eq("active", true).maybeSingle();
      if (choiceError) throw new Error("The TEMP's paper strategy could not be read.");
      if (posting?.paper_strategy_id) {
        const { z } = await import("zod");
        const snapshot = z.object({ id: z.string().uuid(), name: z.string(), kind: z.string(), params: z.unknown() }).safeParse(posting.paper_strategy_snapshot);
        if (!snapshot.success || snapshot.data.id !== posting.paper_strategy_id) throw new Error("The TEMP's frozen paper strategy is invalid. Nothing was evaluated.");
        chosenPaperId = snapshot.data.id;
        strategyRows = [{ id: snapshot.data.id, name: snapshot.data.name, kind: snapshot.data.kind, params: snapshot.data.params as Database["public"]["Tables"]["strategies"]["Row"]["params"] }];
      }
    }
    // A paper-only strategy (a Back 2 the Future copy that failed the gate) never trades real funds:
    // with live on, the same run happens on paper instead.
    if (execution === "live" && (strategyRows ?? []).some((r) => Boolean((r.params as { paper_only?: unknown } | null)?.paper_only))) {
      return runDeskFor({ ...input, forcePaper: true });
    }
    const { strategyDisplayName } = await import("@/domain/strategy-names");
    const strategies = (strategyRows ?? []).map((r) => ({
      id: r.id,
      name: strategyDisplayName(r.name),
      rules: rulesOf(r.params),
      kind: strategyKindOf(r.kind),
      pullback: readPullbackParams((r.params as { pullback?: unknown } | null)?.pullback),
      short: readShortParams((r.params as { short?: unknown } | null)?.short),
      hedge: strategyKindOf(r.kind) === "hedge_point" ? readHedgeParams((r.params as { hedge?: unknown } | null)?.hedge) : null,
    }));
    if (input.tick === "hedge" && strategies[0]?.kind !== "hedge_point") {
      return {
        proposed: 0, refused: 0, stoodAside: 0, suppressed: 0, capRefused: 0, tooSmall: 0,
        concentrationSkipped: 0,
        bookSizeSource: "no Hedge Point strategy armed",
        notes: ["The per-minute tick only runs an armed Hedge Point strategy."],
      };
    }
    if (strategies.length === 0) {
      // Logged on the record of every posted TEMP: no fallback, no house default.
      const { data: posted } = await supabase
        .from("assignments")
        .select("temp_id,job")
        .eq("user_id", userId)
        .eq("active", true);
      const rows = (posted ?? []).filter((p) => input.tempId === undefined || p.temp_id === input.tempId).map((p) => ({
        user_id: userId,
        temp_id: p.temp_id,
        at: new Date(now).toISOString(),
        type: "desk_run",
        payload: {
          id: `desk-run-nostrategy-${now}-${p.temp_id}`,
          at: now,
          tempId: p.temp_id,
          type: "desk_run",
          desk: ((["research", "research_ii", "copilot", "floor", "training"] as const).includes(p.job as Desk) ? p.job : "research") as Desk,
          mode: "live",
          proposed: 0,
          note: "no strategy armed",
          checklist: ["no strategy armed: nothing was evaluated and nothing was proposed"],
        } satisfies DeskRunEvent as unknown as never,
      }));
      if (rows.length > 0) await supabase.from("employment_events").insert(rows);
      return {
        proposed: 0, refused: 0, stoodAside: 0, suppressed: 0, capRefused: 0, tooSmall: 0,
        concentrationSkipped: 0,
        bookSizeSource: "no strategy armed",
        notes: ["no strategy armed: the desk proposes nothing until you arm exactly one strategy."],
      };
    }


    // The whole record, paged: an unpaged read stops at the oldest 1,000 rows
    // and every fold below (last run, career, open book) would go stale.
    const { fetchAllPages } = await import("@/lib/paged");
    const eventRows = await fetchAllPages((from, to) =>
      supabase
        .from("employment_events")
        .select("payload")
        .eq("user_id", userId)
        .order("at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    );
    const events = eventRows.map((r) => r.payload as unknown as EmploymentEvent);

    const roster = foldRoster(events);
    if (roster.length === 0) {
      return {
        proposed: 0, refused: 0, stoodAside: 0, suppressed: 0, capRefused: 0, tooSmall: 0,
        concentrationSkipped: 0,
        bookSizeSource: "no roster",
        notes: ["No TEMP is on your roster, so nothing can propose."],
      };
    }

    // Only TEMPs actually posted to this book work the run. A posting is a
    // decision the holder made; nothing works off the back of being owned.
    const { data: postings, error: postingError } = await supabase
      .from("assignments")
      .select("temp_id,job,mode,active,venue")
      .eq("user_id", userId)
      .eq("active", true)
      .eq("mode", mode);
    if (postingError) throw new Error(postingError.message);
    const assigned = (postings ?? []).filter((p) => rosterHas(roster, p.temp_id) && (input.tempId === undefined || p.temp_id === input.tempId));
    if (assigned.length === 0) {
      return {
        proposed: 0, refused: 0, stoodAside: 0, suppressed: 0, capRefused: 0, tooSmall: 0,
        concentrationSkipped: 0,
        bookSizeSource: "no posting",
        notes: [`No TEMP is posted to a desk in the ${mode} book, so nothing worked this run.`],
      };
    }

    // The holder's saved Agency Settings, read fresh on every run: never cached.
    const { loadRosterPlan } = await import("@/lib/agency-plan.server");
    const { effectiveRole, withAuthority, INFO_ACTION_TEXT } = await import("@/domain/plan");
    const plan = withAuthority(await loadRosterPlan(userId), control.automatic);
    const authority = plan.tradeAuthority;
    const planInserts: ReturnType<typeof planRow>[] = [];
    const planRow = (tempId: number, desk: Desk, note: string, action: NonNullable<DeskRunEvent["plan"]>["action"], role: string) => ({
      user_id: userId,
      temp_id: tempId,
      at: new Date(now).toISOString(),
      type: "desk_run",
      payload: {
        id: `desk-run-plan-${now}-${tempId}`,
        at: now,
        tempId,
        type: "desk_run",
        desk,
        mode: "live",
        proposed: 0,
        note,
        plan: { role, authority, action },
      } satisfies DeskRunEvent as unknown as never,
    });

    // Only TEMPs whose effective role trades may propose or place.
    const traders: typeof assigned = [];
    for (const p of assigned) {
      const r = effectiveRole(plan, p.temp_id);
      if (r.trades) traders.push(p);
      else {
        const postedDesk = (["research", "research_ii", "copilot", "floor", "training"] as const).includes(p.job as Desk)
          ? (p.job as Desk)
          : "research";
        planInserts.push(planRow(p.temp_id, postedDesk, `did not trade: ${r.reason}`, "role_blocked", r.role));
        notes.push(`TEMP #${p.temp_id} did not trade: ${r.reason}.`);
      }
    }
    if (traders.length === 0) {
      if (planInserts.length > 0 && input.tick !== "hedge") await supabase.from("employment_events").insert(planInserts);
      return {
        proposed: 0, refused: 0, stoodAside: 0, suppressed: 0, capRefused: 0, tooSmall: 0,
        concentrationSkipped: 0,
        bookSizeSource: "no trading role",
        notes: [...notes, "No posted TEMP holds a role that trades under your Agency Settings, so nothing was proposed."],
      };
    }

    // The most senior trading TEMP works the run, at the desk it was posted to
    //: capped by the desk its rank actually reaches.
    const ranked = traders
      .map((p) => ({ tempId: p.temp_id, job: p.job, venue: p.venue, career: foldCareer(p.temp_id, events) }))
      .sort((a, b) => b.career.xp - a.career.xp);
    const worker = ranked[0];
    if (!worker) throw new Error("No eligible TEMP is available for this run.");
    const workerRole = effectiveRole(plan, worker.tempId).role;
    const wanted = (["research", "research_ii", "copilot", "floor", "training"] as const).includes(
      worker.job as Desk,
    )
      ? (worker.job as Desk)
      : "research";
    const ownerCleared = automatic;
    const desk: Desk = workingDesk(worker.career.rank, wanted, ownerCleared);
    if (ownerCleared && desk !== wanted) {
      notes.push(`TEMP #${worker.tempId} is posted to ${wanted}; Automatic is on, so it works ${desk} inside your strategy caps.`);
    } else if (desk === "research" || desk === "training") {
      notes.push(`TEMP #${worker.tempId} works ${desk}, which places nothing at rank ${worker.career.rank}. Turn on Automatic (autonomous authority) or finish training to let it trade.`);
    } else if (!rankReaches(worker.career.rank, wanted)) {
      notes.push(`TEMP #${worker.tempId} is posted to ${wanted}; its rank ${worker.career.rank} works ${desk} until promoted.`);
    }

    const { buildBoard } = await import("@/lib/board.server");
    const { mintTokens, buildProposalEmail, sendProposalEmail, proposalEvent, ledgerRow, TOKEN_TTL_MS } =
      await import("@/lib/proposals.server");

    // The holder chooses which venue is worked, and can change it whenever
    // they like. A venue that is switched off is not read at all.
    const board = workPolymarket
      ? await buildBoard(now)
      : { readAt: now, priceable: [], unpriceable: [] };

    // What is already committed in THIS book, read rather than guessed. The
    // two books never share caps, exposure or totals.
    const { data: liveProposals, error: liveError } = await supabase
      .from("proposals")
      .select("condition_id,state,created_at,decided_at,limit_cents,size,symbol,bucket,filled_size,avg_fill_cents")
      .eq("user_id", userId)
      .eq("mode", mode);

    if (liveError) throw new Error(liveError.message);
    const dayStart = startOfUtcDay(now);
    const pendingByCondition = new Set(
      (liveProposals ?? []).filter((p) => p.state === "pending").map((p) => p.condition_id ?? ""),
    );
    const recentlyDecided = new Set(
      (liveProposals ?? [])
        .filter((p) => p.decided_at !== null && now - Date.parse(p.decided_at) < SIX_HOURS)
        .map((p) => p.condition_id ?? ""),
    );
    // Resting size is not owned, but it is committed capital, so it counts.
    const liveStates = ["pending", "approved", "placing", "placed", "resting"];
    let openPositions =
      (liveProposals ?? []).filter((p) => liveStates.includes(p.state)).length +
      foldFinancial(worker.tempId, events).positions.filter((p) => !p.settled).length;
    let spentTodayCents = (liveProposals ?? [])
      .filter(
        (p) =>
          ["approved", "placing", "placed", "resting", "filled"].includes(p.state) &&
          p.decided_at !== null &&
          Date.parse(p.decided_at) >= dayStart,
      )
      .reduce((s, p) => s + p.limit_cents * p.size, 0);

    // Exposure by symbol and by bucket: owned and resting alike.
    const symbolExposure = new Map<string, number>();
    const bucketExposure = new Map<string, number>();
    for (const p of liveProposals ?? []) {
      if (!liveStates.includes(p.state)) continue;
      const cents = p.limit_cents * p.size;
      if (p.symbol) symbolExposure.set(p.symbol, (symbolExposure.get(p.symbol) ?? 0) + cents);
      if (p.bucket) bucketExposure.set(p.bucket, (bucketExposure.get(p.bucket) ?? 0) + cents);
    }
    // At most one proposal per bucket per run: the board is sorted by edge
    // after crossing, so the first market in a bucket to clear is the best one.
    const bucketTakenThisRun = new Set<string>();

    const origin = input.origin;

    // Ask / Auto: a solo agent that went its last two runs without a proposal
    // needs information. Research runs ALONGSIDE pricing, at most once every
    // few hours, and never replaces it: the armed strategy is priced and
    // evaluated on every run below, whatever this step says.
    const workerRuns = events.filter(
      (e): e is DeskRunEvent => e.type === "desk_run" && e.tempId === worker.tempId,
    );
    const lastTwo = workerRuns.slice(-2);
    const lastProposalAt = Math.max(
      0,
      ...events.filter((e) => e.tempId === worker.tempId && e.type === "proposed").map((e) => e.at),
    );
    const needsInfo = lastTwo.length === 2 && lastTwo.every((e) => e.proposed === 0 && e.at > lastProposalAt);
    const lastPlanAction = workerRuns.at(-1)?.plan?.action;
    const researchAts = workerRuns.filter((e) => e.plan?.action === "research").map((e) => e.at);
    const { deskRunStep } = await import("@/domain/plan");
    const infoAction = deskRunStep({
      plan,
      needsInfo,
      openPositions,
      lastResearchAt: researchAts.length > 0 ? Math.max(...researchAts) : null,
      now,
    }).action;
    notes.push(`TEMP #${worker.tempId}: ${INFO_ACTION_TEXT[infoAction]} (role ${workerRole}, ${authority}).`);
    if (input.tick !== "hedge" && infoAction === "needs_info" && lastPlanAction !== "needs_info") {
      await sendNeedsInfoNotice(userId, worker.tempId);
    }

    // Exactly one strategy is armed (a unique index guarantees it). It is the
    // only rule set used anywhere on this run.
    const strategy = strategies[0];
    if (!strategy) throw new Error("No strategy governs this cycle.");
    if (chosenPaperId && worker.tempId !== input.tempId) throw new Error("The selected paper strategy belongs to another TEMP.");
    const checklist: string[] = [];
    const calibrated = edgeFloorFor(worker.tempId, events);
    const ledgerInserts: ReturnType<typeof ledgerRow>[] = [];
    let proposed = 0, refused = 0, stoodAside = 0, suppressed = 0, capRefused = 0, tooSmall = 0;
    let concentrationSkipped = 0;
    let bookSizeSource = "the strategy's daily cap (no wallet is connected yet)";
    let hedgeNotable = false;

    // The armed strategy's kind decides which evaluator runs; nothing else does.
    if (strategy.kind === "reentry") {
      for (const market of board.priceable) {
        const match = matchRule(strategy.rules, factsFor(market));
        if (!("rule" in match)) {
          // Governed by a rule whose own limit refused it: on the checklist.
          if (match.index !== undefined) {
            checklist.push(`${market.question.text}: rule ${match.index + 1}: ${match.reason} ✗`);
          }
          continue;
        }
        const rule = match.rule;
        if (rule.outcome !== "auto" && market.assessment.outcome !== rule.outcome) {
          checklist.push(`${market.question.text}: rule ${match.index + 1}: outcome ${market.assessment.outcome} ≠ ${rule.outcome} ✗`);
          continue;
        }

        const floor = effectiveEdgeFloor(rule.edge_floor_points, calibrated.points);
        // Priced and sized off the ask, gated on the edge that survives it.
        const assessment = tradableAssessment(
          market.assessment,
          market.costCents,
          market.crossEdgePoints,
          floor.points,
        );
        const limitCents = market.costCents;
        const shares = sizeShares(rule, limitCents);

        const record = (type: Parameters<typeof proposalEvent>[0]["type"], detail: string, proposalId: string | null) =>
          ledgerInserts.push(
            ledgerRow({
              userId,
              event: proposalEvent({
                type,
                at: now,
                tempId: worker.tempId,
                proposalId,
                market: market.question.text,
                conditionId: market.conditionId,
                outcome: assessment.outcome,
                limitCents,
                shares,
                modelCents: assessment.modelYesCents,
                venueCents: market.venueYesCents,
                edgePoints: assessment.edgePoints,
                edgeFloorPoints: floor.points,
                strategyId: strategy.id,
                ruleIndex: match.index,
                detail,
              }),
            }),
          );

        // The intent carries the size the strategy actually bought, never a
        // floor of one: an order for nothing is refused, not rounded up.
        if (shares <= 0) {
          tooSmall++;
          record(
            "cap_refused",
            `the stake of $${rule.max_stake_usd.toFixed(2)} buys nothing at ${limitCents.toFixed(1)}c`,
            null,
          );
          continue;
        }
        const intent = intentFrom(assessment, worker.tempId, shares);

        const parsed = parseIntent(intent);
        if (!parsed.ok) {
          refused++;
          record("cap_refused", parsed.reason, null);
          continue;
        }

        const base = contextFor(worker.tempId, events, desk, now, market.question.expiryMs);
        const ctx = ownerMandateContext(base, { desk, edgeFloorPoints: floor.points, dailyCapUsd: rule.daily_cap_usd, ownerCleared });
        bookSizeSource = `the strategy's daily cap of $${rule.daily_cap_usd.toFixed(2)} (no wallet is connected yet)`;

        const verdict = adjudicate(parsed.intent, ctx, now);
        if (verdict.kind === "stood_aside") {
          checklist.push(`${market.question.text}: rule ${match.index + 1}: edge ${assessment.edgePoints}pt vs ${floor.points}pt floor ✗`);
          stoodAside++;
          continue; // the supervisor's stand-aside is already recorded by the decision below
        }
        if (verdict.kind === "refused") {
          refused++;
          record("cap_refused", `supervisor refused: ${verdict.reason}: ${verdict.detail}`, null);
          continue;
        }

        // Size against the venue's own minimum.
        if (market.orderMinSizeShares !== null && shares < market.orderMinSizeShares) {
          tooSmall++;
          record(
            "cap_refused",
            `the venue's minimum order is ${market.orderMinSizeShares} shares and the strategy's stake buys only ${shares}`,
            null,
          );
          continue;
        }

        // Six barriers on one expiry are one opinion, not six edges.
        if (bucketTakenThisRun.has(market.bucket)) {
          concentrationSkipped++;
          record(
            "concentration_skipped",
            `a proposal on ${bucketLabel(market.bucket)} was already taken on this run at a higher edge after crossing: this is the same bet, not another one`,
            null,
          );
          continue;
        }

        // Never propose the same thing twice.
        if (pendingByCondition.has(market.conditionId) || recentlyDecided.has(market.conditionId)) {
          suppressed++;
          record(
            "suppressed_duplicate",
            pendingByCondition.has(market.conditionId)
              ? "a proposal on this market is already waiting for your decision"
              : "this market was decided in the last 6 hours",
            null,
          );
          continue;
        }

        const costCents = shares * limitCents;
        const breach = capBreach({ rule, costCents, openPositions, spentTodayCents });
        if (breach) {
          capRefused++;
          record("cap_refused", `${breach.cap}: ${breach.detail}`, null);
          checklist.push(`${market.question.text}: rule ${match.index + 1}: ${breach.cap} ${breach.detail} ✗`);
          continue;
        }

        const concentration = concentrationBreach({
          rule,
          symbol: market.question.symbol,
          bucket: market.bucket,
          costCents,
          symbolExposureCents: symbolExposure.get(market.question.symbol) ?? 0,
          bucketExposureCents: bucketExposure.get(market.bucket) ?? 0,
        });
        if (concentration) {
          capRefused++;
          record("cap_refused", `${concentration.cap}: ${concentration.detail}`, null);
          checklist.push(`${market.question.text}: rule ${match.index + 1}: ${concentration.cap} ${concentration.detail} ✗`);
          continue;
        }

        checklist.push(
          `${market.question.text}: rule ${match.index + 1}: asset ${rule.asset} ✓, direction ${rule.direction} ✓, days ${rule.min_days}-${rule.max_days} ✓, ` +
            `liquidity/volume/spread ✓, outcome ${assessment.outcome} ✓, edge ${assessment.edgePoints}pt ≥ ${floor.points}pt ✓, ` +
            `shares ${shares} ≤ ${rule.max_shares} ✓, stake $${(costCents / 100).toFixed(2)} ≤ $${rule.max_stake_usd} ✓, ` +
            `daily $${(spentTodayCents / 100).toFixed(2)}/${rule.daily_cap_usd} ✓, open ${openPositions}/${rule.max_open_positions ?? "no limit"} ✓, exposure ✓`,
        );
        const funds = await readVenueFunds(supabase, userId, "polymarket");
        const short = checkVenueFunds(funds, Math.round(costCents));
        if (short) {
          capRefused++;
          record("cap_refused", short.detail, null);
          continue;
        }

        // Read again here: a pause pressed mid-run stops the next order.
        if (!(await isRunning(userId))) {
          notes.push("Trading was paused during this run; nothing further was proposed.");
          break;
        }
        const tokens = mintTokens();
        const expiresAt = new Date(now + TOKEN_TTL_MS);
        const { data: row, error: insertError } = await supabase
          .from("proposals")
          .insert({
            user_id: userId,
            temp_id: worker.tempId,
            strategy_id: strategy.id,
            rule_index: match.index,
            market_id: market.marketId,
            condition_id: market.conditionId,
            token_id: market.tokenId,
            question: market.question.text,
            outcome: assessment.outcome,
            limit_cents: Math.round(limitCents),
            size: shares,
            max_loss_cents: Math.round(costCents),
            model_cents: assessment.modelYesCents,
            venue_cents: market.venueYesCents,
            edge_points: assessment.edgePoints,
            rationale: assessment.rationale,
            state: "pending",
            approve_token_hash: tokens.approveHash,
            reject_token_hash: tokens.rejectHash,
            token_expires_at: expiresAt.toISOString(),
            symbol: market.question.symbol,
            bucket: market.bucket,
            mode,
            expiry_at: new Date(market.question.expiryMs).toISOString(),

          })
          .select("id")
          .single();
        if (insertError) throw new Error(insertError.message);
        {
          const { notifyProposal } = await import("@/lib/notify.server");
          await notifyProposal(userId, { proposalId: row.id, mode: "live", title: market.question.text, automatic });
        }

        // Everything proposed in this run counts against the caps for the
        // rest of it. A run that checked each order against the same opening
        // figures could propose the daily cap several times over.
        openPositions += 1;
        spentTodayCents += Math.round(costCents);
        symbolExposure.set(
          market.question.symbol,
          (symbolExposure.get(market.question.symbol) ?? 0) + costCents,
        );
        bucketExposure.set(market.bucket, (bucketExposure.get(market.bucket) ?? 0) + costCents);

        if (emailing && approvalEmail) {
          const mail = buildProposalEmail({
            question: market.question.text,
            expiresIso: new Date(market.question.expiryMs).toISOString(),
            outcome: assessment.outcome,
            limitCents,
            shares,
            modelCents:
              assessment.outcome === "yes"
                ? assessment.modelYesCents
                : assessment.modelYesCents === null
                  ? null
                  : Math.round((100 - assessment.modelYesCents) * 10) / 10,
            venueCents: limitCents,
            edgePoints: assessment.edgePoints,
            floorPoints: floor.points,
            floorBound: floor.bound,
            strategyName: strategy.name,
            ruleNumber: match.index + 1,
            tempId: worker.tempId,
            rationale: assessment.rationale,
            approveUrl: `${origin}/approve/${tokens.approveToken}`,
            rejectUrl: `${origin}/reject/${tokens.rejectToken}`,
            deadlineUtc: expiresAt.toISOString(),
          });
          await sendProposalEmail({ to: approvalEmail, ...mail });
        }


        pendingByCondition.add(market.conditionId);
        bucketTakenThisRun.add(market.bucket);
        proposed++;
        if (automatic) {
          const decided = await autoDecide(row.id, userId);
          notes.push(`placed automatically: ${market.question.text}: ${decided.headline}`);
        }
        record(
          "proposed",
          automatic
            ? `${mode}: decided automatically by the server inside the strategy caps`
            : emailing
            ? `${mode}: emailed to ${approvalEmail}; the links expire in 24 hours`
            : `${mode}: waiting on your decision in the app; it expires in 24 hours`,
          row.id,
        );
      }
    }


    // ------------------------------------------------------------- Kraken
    // Same pipeline, one venue more: assessment, typed intent, parseIntent,
    // adjudicate, proposal, holder approval. Nothing here places an order.
    // The TEMP's own posting picks the spot venue: "kraken", "robinhood", or
    // "both" (each decision buys where it is cheapest after fees).
    const spotVenue: "kraken" | "robinhood" | "both" =
      venueChoice === "kraken" || venueChoice === "robinhood" ? venueChoice : worker.venue === "robinhood" ? "robinhood" : worker.venue === "both" ? "both" : "kraken";
    let spotPriced = 0;
    if (workKraken) {
      const budget: SpotBudget = {
        openPositions,
        spentTodayCents,
        symbolExposure: new Map([...symbolExposure].map(([k, v]) => [assetOf(k), v] as const).reduce((m, [k, v]) => m.set(k, (m.get(k) ?? 0) + v), new Map<string, number>())),
        bucketExposure: new Map(bucketExposure),
      };
      const shared = {
        supabase, userId, mode, execution, now, origin, desk, worker, events, strategy,
        calibratedPoints: calibrated.points, budget, checklist,
        approvalEmail, emailing, automatic, ownerCleared, ledgerInserts,
      };
      const passes: { proposed: number; refused: number; capRefused: number; tooSmall: number; suppressed: number; notes: readonly string[]; stoodAside?: number; priced: number }[] = [];
      let krakenAssets: ReadonlySet<string> | undefined;
      let robinhoodAssets: ReadonlySet<string> | undefined;
      let venueReason: ((a: string) => string | undefined) | undefined;
      if (strategy.kind === "hedge_point") {
        const { runHedgePointPass } = await import("@/lib/hedge-point-desk.server");
        const r = await runHedgePointPass({ ...shared, worker: { tempId: worker.tempId }, strategy: { id: strategy.id, name: strategy.name, rules: strategy.rules, hedge: strategy.hedge } });
        hedgeNotable = r.notable;
        passes.push(r);
      } else if (strategy.kind === "short") {
        // PAPER only, whatever the live setting: there is no live short path.
        const { runShortPass } = await import("@/lib/short-desk.server");
        passes.push(await runShortPass({ supabase, userId, now, worker: { tempId: worker.tempId }, strategy: { id: strategy.id, name: strategy.name, short: strategy.short }, checklist, ledgerInserts }));
        if (execution === "live") notes.push("Short (paper) is armed: it only ever trades paper money, so no live order was proposed this run.");
      } else if (strategy.kind === "pullback") {
        const { runPullbackPass } = await import("@/lib/pullback-desk.server");
        passes.push(await runPullbackPass({ ...shared, worker: { tempId: worker.tempId, venue: spotVenue }, strategy: { id: strategy.id, name: strategy.name, rules: strategy.rules, pullback: strategy.pullback } }));
      } else if (spotVenue === "both" && strategy.kind === "reentry") {
        const { planSpotVenues } = await import("@/lib/robinhood-desk.server");
        const plan = await planSpotVenues({ userId, execution, strategies: [strategy], now });
        krakenAssets = plan.kraken;
        robinhoodAssets = plan.robinhood;
        venueReason = (a) => plan.reasons.get(a);
      }
      if (strategy.kind === "reentry" && spotVenue !== "robinhood" && (!krakenAssets || krakenAssets.size > 0)) {
        const { runKrakenPass } = await import("@/lib/kraken-desk.server");
        passes.push(await runKrakenPass({ ...shared, ...(krakenAssets ? { onlyAssets: krakenAssets } : {}), ...(venueReason ? { venueReason } : {}) }));
      }
      if (strategy.kind === "reentry" && spotVenue !== "kraken" && (!robinhoodAssets || robinhoodAssets.size > 0)) {
        const { runRobinhoodPass } = await import("@/lib/robinhood-desk.server");
        passes.push(await runRobinhoodPass({ ...shared, ...(robinhoodAssets ? { onlyAssets: robinhoodAssets } : {}), ...(venueReason ? { venueReason } : {}) }));
      }
      // Playbook matches queued since the last run: sized within the armed
      // strategy's caps (after its own pass, so they share one budget) and
      // decided by the holder's mode: Manual proposes, Automatic places one
      // order. Short (paper) never reaches live.
      if (execution === "live" && strategy.kind !== "short" && spotVenue !== "robinhood" && input.tick !== "hedge") {
        const { runPlaybookLivePass } = await import("@/lib/playbook-live.server");
        const pbEmailing = !automatic && prefs.proposalsEmail && Boolean(process.env["RESEND_API_KEY"]) && Boolean(approvalEmail);
        const r = await runPlaybookLivePass({ ...shared, emailing: pbEmailing });
        if (r.playbook > 0) notes.push(`Playbook: ${r.playbook} match${r.playbook === 1 ? "" : "es"} checked for live; ${r.proposed} ${automatic ? "decided automatically" : "sent to you for approval"}.`);
        passes.push(r);
      }
      for (const p of passes) {
        proposed += p.proposed;
        refused += p.refused;
        capRefused += p.capRefused;
        tooSmall += p.tooSmall;
        suppressed += p.suppressed;
        stoodAside += p.stoodAside ?? 0;
        spotPriced += p.priced;
        for (const n of p.notes) notes.push(n);
      }
    } else {
      notes.push("Spot is switched off, so no Kraken or Robinhood pair was read this run.");
    }
    if (!workPolymarket && spotOnly) {
      notes.push("The prediction market is switched off, so no Polymarket book was read this run.");
    }


    // One run record per run, carrying the plan in effect. A per-minute Hedge
    // Point tick records a run only when something happened.
    if (input.tick !== "hedge" || proposed > 0 || hedgeNotable) ledgerInserts.push(
      ledgerRow({
        userId,
        event: {
          id: `desk-run-${now}-${worker.tempId}`,
          at: now,
          tempId: worker.tempId,
          type: "desk_run",
          desk,
          mode,
          proposed,
          note:
            proposed === 0
              ? `priced ${spotPriced} spot pair${spotPriced === 1 ? "" : "s"} and ${board.priceable.length} prediction market${board.priceable.length === 1 ? "" : "s"}; proposed nothing`
              : `proposed ${proposed} as ${workerRole}, ${authority}`,
          plan: { role: workerRole, authority, action: infoAction },
          checklist: checklist.length > 0 ? checklist.slice(0, 40) : [`${strategy.name}: no market reached a rule check this run`],
        },
      }),
    );

    if (ledgerInserts.length > 0 || planInserts.length > 0) {
      const { error: ledgerError } = await supabase
        .from("employment_events")
        .insert([...ledgerInserts, ...(input.tick === "hedge" ? [] : planInserts)] as never);
      if (ledgerError) throw new Error(ledgerError.message);
    }

    if (proposed === 0)
      notes.push(
        `Nothing cleared the effective floor and the caps on this ${execution === "paper" ? "PAPER" : "live"} run. That is a result, not a silence.`,
      );
    notes.push(`Priced ${spotPriced} spot pairs and ${board.priceable.length} prediction markets; ${board.unpriceable.length} prediction markets could not be priced.`);

    return {
      proposed, refused, stoodAside, suppressed, capRefused, tooSmall,
      concentrationSkipped, bookSizeSource, notes,
    };
}
