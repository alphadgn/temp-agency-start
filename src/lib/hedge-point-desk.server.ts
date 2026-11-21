import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { Desk, EmploymentEvent } from "@/domain/events";
import type { StrategyRule } from "@/domain/strategy";
import type { EntryFeatures } from "@/domain/trade-features";
import { contextFor, ownerMandateContext } from "@/domain/desk";
import { adjudicate, parseIntent } from "@/domain/supervisor";
import { assetOf, commitToBudget, evaluateSpotRule, formatChecklist, governingSpotRule, spreadBpsOf, type SpotBudget } from "@/domain/rule-check";
import { allowlistPermits } from "@/domain/kraken";
import { DEFAULT_TAKER_RATE } from "@/domain/fees";
import { genericEntryFeatures } from "@/domain/trade-features";
import { floorUsdOf, worstCaseUsd } from "@/domain/risk-budget";
import { basisBps, dealerFeedCurrency } from "@/domain/dealer-gamma";
import { atrWilder, flowImbalance, relativeVolume, MINUTE_MS, type FlowBar } from "@/domain/order-flow";
import {
  HEDGE_POINT_CODE_VERSION,
  INITIAL_MACHINE,
  afterClose,
  buildExitPlan,
  dailyLossBlock,
  flowLevels,
  hedgeLabel,
  planHedgeEntry,
  revalidateFill,
  shortsPermitted,
  sizeHedge,
  stepBar,
  type HedgeMachine,
  type HedgeParams,
  type Level,
  type Lifecycle,
  type Setup,
  type Signal,
} from "@/domain/hedge-point";

/**
 * The Hedge Point desk pass. Called only from runDeskFor (so every gate has
 * already passed: live opt-in, kill switch, trading state, roster, posting,
 * role), once per completed 1-minute bar by the per-minute cron and on the
 * regular desk run. The lifecycle per instrument is persisted in
 * `hedge_point_state`; a compare-and-set on the last processed bar makes a
 * duplicate worker a no-op, and a restart replays at most the last few bars
 * from stored state. Live entries end at the same typed intent, adjudicate,
 * shared rule checker and confirmCore as every other spot buy. Exits belong
 * to positions.server.ts.
 */

export interface HedgePassInput {
  readonly supabase: SupabaseClient<Database>;
  readonly userId: string;
  readonly execution: "paper" | "live";
  readonly now: number;
  readonly origin: string;
  readonly desk: Desk;
  readonly worker: { readonly tempId: number };
  readonly events: readonly EmploymentEvent[];
  readonly strategy: { id: string; name: string; rules: StrategyRule[]; hedge: HedgeParams | null };
  readonly budget: SpotBudget;
  readonly checklist: string[];
  readonly approvalEmail: string | null;
  readonly emailing: boolean;
  readonly automatic: boolean;
  readonly ownerCleared?: boolean;
  readonly ledgerInserts: unknown[];
}

export interface HedgePassOutcome {
  proposed: number;
  refused: number;
  capRefused: number;
  tooSmall: number;
  suppressed: number;
  stoodAside: number;
  priced: number;
  notes: string[];
  /** An entry was made or a confirmed signal was refused: worth a run record on a per-minute tick. */
  notable: boolean;
}

const REPLAY_BARS = 10;

async function admin() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

type StateRow = {
  state: string; setup: unknown; last_bar_at: string | null; cooldown_until: string | null; position_id: string | null; last_reason: string | null;
};

function machineOf(row: StateRow | null): HedgeMachine {
  if (!row) return INITIAL_MACHINE;
  return {
    state: row.state as Lifecycle,
    setup: (row.setup ?? null) as Setup | null,
    lastBarT: row.last_bar_at ? Date.parse(row.last_bar_at) : null,
    cooldownUntil: row.cooldown_until ? Date.parse(row.cooldown_until) : null,
    reason: row.last_reason ?? "",
  };
}

const fx = (n: number | null | undefined, d = 2) => (n === null || n === undefined || !Number.isFinite(n) ? "n/a" : n.toFixed(d));

export async function runHedgePointPass(input: HedgePassInput): Promise<HedgePassOutcome> {
  const out: HedgePassOutcome = { proposed: 0, refused: 0, capRefused: 0, tooSmall: 0, suppressed: 0, stoodAside: 0, priced: 0, notes: [], notable: false };
  const { supabase, userId, now, worker, strategy } = input;
  const p = strategy.hedge;
  if (!p) {
    input.checklist.push(`${strategy.name}: its settings no longer validate; nothing was evaluated. Open the strategy page and save them again ✗`);
    return out;
  }
  const label = hedgeLabel(p);
  // The Kalshi listing is paper only, whatever the live setting.
  const execution: "paper" | "live" = p.venue === "kalshi" ? "paper" : input.execution;
  const paper = execution === "paper";
  if (p.venue === "kalshi" && input.execution === "live") out.notes.push(`${label} on Kalshi CLI is paper only: no live order was proposed.`);
  const shorts = shortsPermitted(p, execution);
  const db = await admin();
  const { isRunning } = await import("@/lib/trading-state.server");
  const { assetPairs, ticker } = await import("@/lib/kraken.server");
  const { readFlowBars } = await import("@/lib/order-flow.server");
  const { latestDealerGamma } = await import("@/lib/dealer-gamma.server");
  const { createPendingPosition } = await import("@/lib/positions.server");
  const { loadKraken } = await import("@/lib/kraken-credentials.server");

  // Equity: live = the Kraken book (never more than the allocation when one is set);
  // paper = the holder's allocation, else the connected Kraken equity. Unknown = no entries.
  let account: Awaited<ReturnType<typeof loadKraken>> = null;
  let equityUsd: number | null = null;
  let freeUsd: number | null = null;
  let openWorstUsd = 0;
  if (!paper || p.allocated_equity_usd === null) {
    account = await loadKraken(userId).catch(() => null);
    if (account?.key) {
      const { readKrakenBook } = await import("@/lib/kraken-book.server");
      const book = await readKrakenBook(account.key).catch(() => null);
      if (book?.ok) {
        equityUsd = book.totalUsd;
        freeUsd = book.freeCashUsd;
      }
    }
  }
  if (!paper && !account?.key) {
    input.checklist.push(`${label}: Kraken is not connected ✗`);
    return out;
  }
  if (p.allocated_equity_usd !== null) equityUsd = paper ? p.allocated_equity_usd : equityUsd === null ? null : Math.min(equityUsd, p.allocated_equity_usd);
  if (!paper) openWorstUsd = await (await import("@/lib/risk-budget.server")).openWorstCaseUsd(userId, "kraken", "live", DEFAULT_TAKER_RATE);
  const { loadEntryBook, blockFromBook } = await import("@/lib/entry-quality.server");
  let entryBook: Awaited<ReturnType<typeof loadEntryBook>>;
  try {
    entryBook = await loadEntryBook(userId);
  } catch {
    input.checklist.push(`${label}: open positions could not be read, so no new entry was placed ✗`);
    return out;
  }

  // The daily strategy loss ceiling: realised today on this strategy and book.
  const dayStart = Math.floor(now / 86_400_000) * 86_400_000;
  const { data: mine } = await db.from("positions").select("id,pair,status,realised_usd,closed_at,side").eq("user_id", userId).eq("strategy_id", strategy.id).eq("mode", execution);
  const realisedToday = (mine ?? [])
    .filter((r) => r.status === "open" || (r.closed_at !== null && Date.parse(r.closed_at) >= dayStart))
    .reduce((s, r) => s + Number(r.realised_usd ?? 0), 0);
  const lossBlock = equityUsd === null ? null : dailyLossBlock(realisedToday, equityUsd, p.daily_loss_pct);
  const openMine = (mine ?? []).filter((r) => r.status === "open" || r.status === "pending_entry").length;
  const { data: bookRows } = await db.from("positions").select("id,pair,status,closed_at").eq("user_id", userId).eq("mode", execution).in("status", ["pending_entry", "open"]);
  const busy = new Set((bookRows ?? []).map((r) => r.pair));

  const specs = await assetPairs();
  for (const asset of p.assets) {
    const pair = `${asset === "BTC" ? "XBT" : asset}/${p.quote}`;
    const head = `${pair} ${label}`;
    const spec = specs.get(pair);
    if (!spec) {
      input.checklist.push(`${head}: Kraken does not list this pair ✗`);
      continue;
    }
    const g = governingSpotRule(strategy.rules, asset);
    const ruleIndex = g?.index ?? 0;
    const currency = p.variant === "full" ? dealerFeedCurrency(asset) : null;
    if (p.variant === "full" && currency === null) {
      // SOL and every non-crypto market: no options feed. Never another underlying's gamma, never a silent switch to flow-only.
      input.checklist.push(`${head}: Full mode: Awaiting data — no options feed for ${asset}. Not evaluated ✗`);
      await saveState(userId, strategy.id, pair, execution, { ...INITIAL_MACHINE, state: "blocked", reason: "awaiting data: no options feed" }, null);
      continue;
    }

    // State and lifecycle sync with the position this machine opened.
    const { data: stRow } = await db.from("hedge_point_state").select("state,setup,last_bar_at,cooldown_until,position_id,last_reason").eq("user_id", userId).eq("strategy_id", strategy.id).eq("pair", pair).eq("mode", execution).maybeSingle();
    let m = machineOf(stRow as StateRow | null);
    let positionId = (stRow as StateRow | null)?.position_id ?? null;
    if (positionId) {
      const pr = (mine ?? []).find((r) => r.id === positionId);
      if (!pr || pr.status === "cancelled") { m = { ...m, state: "watching", reason: "entry cancelled" }; positionId = null; }
      else if (pr.status === "closed") { m = afterClose(m, pr.closed_at ? Date.parse(pr.closed_at) : now, p); positionId = null; }
      else m = { ...m, state: pr.status === "pending_entry" ? "entry_pending" : "open" };
    }

    // Completed bars: enough for ATR, RV and (flow-only) the prior UTC day.
    const lookbackMs = p.variant === "flow" ? now - dayStart + 86_400_000 + MINUTE_MS : (p.min_bars + p.rv_lookback + REPLAY_BARS + 5) * MINUTE_MS;
    let bars: FlowBar[] = [];
    try {
      bars = await readFlowBars(pair, now - lookbackMs, now);
    } catch (e) {
      input.checklist.push(`${head}: trade-flow bars not read (${e instanceof Error ? e.message : "error"}) ✗`);
      continue;
    }
    out.priced += 1;
    const latest = bars.at(-1) ?? null;
    const expectedLast = Math.floor(now / MINUTE_MS) * MINUTE_MS - MINUTE_MS;
    const marketStale = latest === null ? "no trade-flow bars stored yet" : now - (latest.t + MINUTE_MS) > p.market_data_age_s * 1000 + MINUTE_MS ? `market data stale: last completed bar ${new Date(latest.t).toISOString().slice(11, 16)} UTC` : null;

    // Fresh quote (entry, spread, basis).
    const fetchedAt = Date.now();
    const top = await ticker(spec).catch(() => null);
    const mid = top?.bid && top?.ask ? (top.bid + top.ask) / 2 : null;

    // Full mode: the latest stored point-in-time dealer-gamma snapshot.
    let regime: HedgePassRegime = "flow";
    let fullLevels: Level[] = [];
    const feedBlockers: string[] = [];
    let gammaAt: number | null = null;
    if (p.variant === "full" && currency) {
      const gs = await latestDealerGamma(currency, p.gex_neutral_band_pct).catch(() => null);
      if (!gs) {
        feedBlockers.push("dealer positioning unavailable: no snapshot stored");
        regime = "unknown";
      } else {
        gammaAt = gs.observedAt;
        const age = (now - gs.observedAt) / 1000;
        if (age > p.dealer_feed_age_s) feedBlockers.push(`dealer feed stale (${Math.round(age)}s old > ${p.dealer_feed_age_s}s)`);
        const b = mid === null ? null : basisBps(mid, gs.indexPrice);
        if (b === null) feedBlockers.push("basis unknown (no Kraken mid)");
        else if (b > p.max_basis_bps) feedBlockers.push(`basis ${fx(b, 1)} bps between Kraken mid and Deribit index > ${p.max_basis_bps} bps`);
        regime = gs.regime;
        fullLevels = gs.levels.map((l) => ({ price: l.price, kind: l.kind }));
      }
    }

    // Bars to step: new ones only, at most the last few (restart recovery).
    const fresh = bars.filter((b) => m.lastBarT === null || b.t > m.lastBarT);
    const toStep = (m.lastBarT === null ? fresh.slice(-1) : fresh).slice(-REPLAY_BARS);
    if (bars.length === 0) {
      input.checklist.push(`${head}: no completed trade-flow bars stored yet; the per-minute job collects them from Kraken public trades`);
      continue;
    }
    if (toStep.length === 0) {
      input.checklist.push(`${head}: ${m.state}: ${m.reason || "no new completed bar"}`);
      continue;
    }
    // Claim the bars: a second worker that read the same state loses here.
    const newest = toStep.at(-1)!.t;
    if (!(await claimBars(userId, strategy.id, pair, execution, m.lastBarT, newest))) {
      input.checklist.push(`${head}: bar ${new Date(newest).toISOString().slice(11, 16)} already handled by another run`);
      continue;
    }

    let signal: Signal | null = null;
    let signalLevels: readonly Level[] = [];
    let lastNote = "";
    let lastCtx: { atr: number | null; f: number | null; rv: number | null } = { atr: null, f: null, rv: null };
    for (const bar of toStep) {
      const i = bars.indexOf(bar);
      const window = bars.slice(0, i + 1);
      const levels = p.variant === "full" ? fullLevels : flowLevels(bars, i, p.flow_level_lookback);
      const blockers = [...feedBlockers];
      if (window.length < p.min_bars) blockers.push(`warming up: ${window.length} of ${p.min_bars} bars`);
      if (bar.t === latest?.t && marketStale) blockers.push(marketStale);
      const ctx = {
        bar,
        prevClose: bars[i - 1]?.c ?? null,
        atr: atrWilder(window, p.atr_period),
        f: flowImbalance(bar),
        rv: relativeVolume(window, p.rv_lookback),
        levels,
        regime,
        blockers,
        positionOpen: busy.has(pair) || positionId !== null,
      };
      lastCtx = { atr: ctx.atr, f: ctx.f, rv: ctx.rv };
      const r = stepBar(m, ctx, p, shorts);
      m = r.machine;
      lastNote = r.note;
      if (r.signal) {
        if (bar.t !== expectedLast || bar.t !== latest?.t) {
          // A missed bar replayed after a restart: never chase an old signal.
          m = { ...m, state: "cancelled", reason: `signal on ${new Date(bar.t).toISOString().slice(11, 16)} UTC was not the latest bar: not entered` };
          lastNote = m.reason;
        } else {
          signal = r.signal;
          signalLevels = levels;
        }
      }
    }
    const values = `regime ${regime}${gammaAt ? ` (as of ${new Date(gammaAt).toISOString().slice(11, 19)})` : ""}, F ${fx(lastCtx.f)}, RV ${fx(lastCtx.rv)}, ATR ${fx(lastCtx.atr, spec.pairDecimals)}, spread ${fx(spreadBpsOf(top?.bid ?? null, top?.ask ?? null), 2)} bps`;

    if (!signal) {
      input.checklist.push(`${head}: ${m.state}: ${lastNote} (${values})`);
      out.stoodAside += 1;
      await saveState(userId, strategy.id, pair, execution, m, positionId);
      continue;
    }

    // ---- A confirmed signal on the latest bar: enter on the fresh quote, or cancel.
    out.notable = true;
    const refuse = async (why: string, kind: "refused" | "capRefused" | "tooSmall" = "refused") => {
      out[kind] += 1;
      m = { ...m, state: "cancelled", setup: null, reason: why };
      input.checklist.push(`${head}: ${signal!.trigger}; NOT entered: ${why} ✗`);
      await saveState(userId, strategy.id, pair, execution, m, positionId);
    };
    if (lossBlock) { await refuse(lossBlock, "capRefused"); continue; }
    if (openMine >= p.max_open_positions) { await refuse(`max open positions ${openMine}/${p.max_open_positions}`, "capRefused"); continue; }
    if (busy.has(pair)) { await refuse(`a ${pair} position is already open or waiting`); continue; }
    if (equityUsd === null) { await refuse(paper ? "allocated equity unknown: set an allocated equity on the strategy page or connect Kraken" : "account equity unknown"); continue; }
    if (signal.side === "short" && !shorts) { await refuse("shorts are not permitted here"); continue; }
    const quality = blockFromBook(entryBook, {
      holderId: userId,
      family: "hedge",
      asset: assetOf(pair),
      direction: signal.side === "short" ? "short" : "long",
      longOnly: signal.side !== "short",
      stakeUsd: p.max_stake_usd,
      maxSymbolExposureUsd: p.max_stake_usd,
      availableCashUsd: paper ? null : freeUsd,
      cashRequired: !paper,
    });
    if (quality) { await refuse(quality, "capRefused"); continue; }
    if (!paper) {
      const permitted = allowlistPermits(account!.allowlist, pair);
      if (!permitted.allowed) { await refuse(`pair not permitted: ${permitted.detail}`); continue; }
    }
    const plan = planHedgeEntry({ signal, quote: { bid: top?.bid ?? null, ask: top?.ask ?? null, ageMs: Date.now() - fetchedAt }, params: p, levels: signalLevels });
    if (!plan.ok) { await refuse(plan.reason); continue; }
    const floor = floorUsdOf(p.min_account_balance_usd, equityUsd);
    const size = sizeHedge({
      equityUsd, riskPct: p.risk_per_trade_pct, entry: plan.entry, stop: plan.stop, feeRate: DEFAULT_TAKER_RATE, slippageBps: p.slippage_bps,
      lotDecimals: spec.lotDecimals, orderMin: spec.orderMin, freeCashUsd: paper ? null : freeUsd, maxStakeUsd: p.max_stake_usd,
      dailyCapLeftUsd: p.daily_cap_usd - input.budget.spentTodayCents / 100,
      riskBudgetLeftUsd: paper ? null : Math.max(0, equityUsd - floor - openWorstUsd),
    });
    if (!size.ok) { await refuse(`${size.line}; ${size.reason}`, "tooSmall"); continue; }
    const costUsd = size.qty * plan.entry;
    const features = {
      ...genericEntryFeatures({
        price: plan.entry, entry_side: signal.kind === "breakout" ? "breakout" : "dip", trigger: signal.trigger,
        spread_bps: plan.spreadBps, fee_rate: DEFAULT_TAKER_RATE, stop: plan.stop, target: plan.target, candle_interval_minutes: 1,
        stake_usd: costUsd,
        thresholds: { flow_threshold: p.flow_threshold, min_rv: p.min_rv, min_rr: p.min_rr, proximity_atr: p.level_proximity_atr, buffer_atr: p.break_buffer_atr, risk_per_trade_pct: p.risk_per_trade_pct },
      }),
      hedge: {
        code_version: HEDGE_POINT_CODE_VERSION, strategy_version: p.version, variant: p.variant, regime: signal.regime,
        level: signal.level, level_kind: signal.levelKind, f: signal.f, rv: signal.rv, atr: signal.atr, side: signal.side, setup: signal.kind,
        signal_bar: new Date(signal.barT).toISOString(), gamma_observed_at: gammaAt ? new Date(gammaAt).toISOString() : null,
        quote_read_at: new Date(fetchedAt).toISOString(), r: plan.r, rr: plan.rr, sizing: size.line, binding_limit: size.bindingLimit,
      },
    } as unknown as EntryFeatures;
    const exitPlan = buildExitPlan({ params: p, signal, plan, levels: signalLevels, feeRate: DEFAULT_TAKER_RATE, lotDecimals: spec.lotDecimals });
    const rationale = `${label}: ${signal.trigger}. Entry ${plan.entry}, stop ${fx(plan.stop, spec.pairDecimals)}, target ${fx(plan.target, spec.pairDecimals)} (${fx(plan.rr)}R). ${size.line}.`;
    const { proposalEvent, ledgerRow } = await import("@/lib/proposals.server");
    const pushEvent = (type: "placed" | "proposed" | "cap_refused", detail: string, proposalId: string | null) =>
      input.ledgerInserts.push(ledgerRow({ userId, event: proposalEvent({
        type, at: now, tempId: worker.tempId, proposalId, market: `${pair} spot (Kraken)`, conditionId: null, outcome: null,
        limitCents: plan.entry * 100, shares: size.qty, modelCents: plan.target * 100, venueCents: plan.entry * 100, edgePoints: ((plan.target - plan.entry) / plan.entry) * 100,
        edgeFloorPoints: 0, strategyId: strategy.id, ruleIndex, detail,
      }) }));

    if (!(await isRunning(userId))) {
      await refuse("trading is paused or stopped");
      break;
    }

    if (paper) {
      // Simulated fill at the quote with slippage against us, rechecked before it is booked.
      const slip = p.slippage_bps / 10_000;
      const fill = signal.side === "long" ? plan.entry * (1 + slip) : plan.entry * (1 - slip);
      const re = revalidateFill({ side: signal.side, fill, stop: plan.stop, params: p, levels: signalLevels, ownLevel: signal.level });
      if (!re.ok) { await refuse(re.reason); continue; }
      const paperMod = await import("@/lib/paper.server");
      const common = {
        supabase, userId, tempId: worker.tempId, strategyId: strategy.id, ruleIndex, venue: "kraken" as const, pair, symbol: spec.base,
        volume: size.qty, slippagePoints: p.slippage_bps, modelCents: re.target * 100, edgePoints: ((re.target - plan.entry) / plan.entry) * 100,
        rationale: `PAPER ${rationale}`, now, ledgerInserts: input.ledgerInserts,
      };
      const filled = signal.side === "long"
        ? await paperMod.simulatePaperFill({ ...common, askPrice: plan.entry })
        : await paperMod.simulatePaperShortOpen({ ...common, bidPrice: plan.entry });
      const entry = filled.priceCents / 100;
      const id = await createPendingPositionReturningId(createPendingPosition, {
        userId, tempId: worker.tempId, proposalId: filled.proposalId, strategyId: strategy.id, venue: "kraken", mode: "paper", pair, symbol: spec.base,
        stop: plan.stop, target: re.target, breakoutHigh: null, params: { ...exitPlan, r: re.r, first_target: re.first, revalidation: "ok" },
        openNow: { qty: size.qty, entry }, side: signal.side, features, strategyParams: p,
      });
      commitToBudget(input.budget, asset, `kraken:${pair}`, filled.costCents + filled.feeCents);
      busy.add(pair);
      positionId = id;
      m = { ...m, state: "open", setup: null, reason: `PAPER ${signal.side} entered at ${entry}` };
      out.proposed += 1;
      pushEvent("placed", `PAPER ${label} ${signal.side} at ${entry}; stop ${fx(plan.stop, spec.pairDecimals)}, target ${fx(re.target, spec.pairDecimals)}`, filled.proposalId);
      input.checklist.push(`${head}: PAPER ${signal.side} entered: ${signal.trigger}; ${size.line} ✓`);
      await saveState(userId, strategy.id, pair, execution, m, positionId, `${strategy.id}:${pair}:${signal.barT}`);
      continue;
    }

    // ---- Live: long only (Kraken spot), the shared caps, adjudicate, then confirmCore.
    if (signal.side !== "long" || !g) { await refuse("live entries are long only on Kraken spot"); continue; }
    const ev = evaluateSpotRule(g.rule, {
      asset: pair, signals: await (await import("@/lib/signals.server")).readSignalsFor(g.rule, pair), nowMs: Date.now(), edgePoints: ((plan.target - plan.entry) / plan.entry) * 100, calibratedPmPoints: 0, costUsd, volume: size.qty,
      spreadBps: plan.spreadBps, volume24hUsd: top?.volume24h != null && top?.vwap24h != null ? top.volume24h * top.vwap24h : null, depthUsd: null,
      openPositions: input.budget.openPositions, spentTodayCents: input.budget.spentTodayCents,
      symbolExposureCents: input.budget.symbolExposure.get(assetOf(asset)) ?? 0, bucketExposureCents: input.budget.bucketExposure.get(`kraken:${pair}`) ?? 0,
      stopPrice: plan.stop,
      risk: { equityUsd, freeCashUsd: freeUsd, openWorstUsd, stopPrice: plan.stop, feeRate: DEFAULT_TAKER_RATE },
    });
    if (!ev.pass) { await refuse(`caps ${formatChecklist(ruleIndex, ev.checks.filter((c) => c.pass !== null))}`, "capRefused"); continue; }
    const limitCents = plan.entry * 100;
    const parsed = parseIntent({
      kind: "spot_buy", tempId: worker.tempId, market: `${pair} spot (Kraken)`, questionId: `kraken:${pair}`, pair, limitCents, volume: size.qty,
      edgePoints: ((plan.target - plan.entry) / plan.entry) * 100, rationale, stopCents: plan.stop * 100, feeRate: DEFAULT_TAKER_RATE,
    });
    if (!parsed.ok) { await refuse("intent did not parse"); continue; }
    const ctx = ownerMandateContext(contextFor(worker.tempId, input.events, input.desk, now, now + 365 * 86_400_000), { desk: input.desk, edgeFloorPoints: 0, dailyCapUsd: p.daily_cap_usd, ownerCleared: input.ownerCleared === true });
    const verdict = adjudicate(parsed.intent, ctx, now);
    if (verdict.kind === "stood_aside") { await refuse("supervisor stood aside"); continue; }
    if (verdict.kind === "refused") { await refuse(`supervisor refused: ${verdict.reason}: ${verdict.detail}`); continue; }
    if (!account!.canTrade || !account!.key) { await refuse("the Kraken key cannot create orders", "capRefused"); continue; }
    const { checkVenueFunds, readVenueFunds } = await import("@/lib/funds.server");
    const shortFunds = checkVenueFunds(await readVenueFunds(supabase, userId, "kraken"), Math.round(costUsd * 100));
    if (shortFunds) { await refuse(shortFunds.detail, "capRefused"); continue; }
    const { preflightOrder } = await import("@/lib/kraken.server");
    // Idempotency: the userref is derived from the signal bar, so a retry of the same bar maps to the same order reference.
    const userref = Math.floor(signal.barT / 1000) % 2_000_000_000;
    const maker = p.entry_order_type === "limit_post_only";
    const pre = await preflightOrder({ spec, volume: size.qty, limitPrice: plan.entry, userref, accountLabel: account!.accountLabel, postOnly: maker }, account!.key);
    if (!pre.ok) { await refuse(`pre-flight rejected: ${pre.detail}`); continue; }
    const { mintTokens, buildProposalEmail, sendProposalEmail, TOKEN_TTL_MS } = await import("@/lib/proposals.server");
    const tokens = mintTokens();
    const expiresAt = new Date(now + Math.min(TOKEN_TTL_MS, 10 * MINUTE_MS));
    const { data: row, error } = await supabase.from("proposals").insert({
      user_id: userId, temp_id: worker.tempId, strategy_id: strategy.id, rule_index: ruleIndex, venue: "kraken", pair, userref,
      question: `Buy ${pair} spot on Kraken (${account!.accountLabel}): ${label}`, outcome: "spot",
      limit_cents: Math.round(limitCents), size: size.qty, max_loss_cents: Math.round(costUsd * 100),
      model_cents: plan.target * 100, venue_cents: plan.entry * 100, edge_points: ((plan.target - plan.entry) / plan.entry) * 100,
      rationale: `${rationale} Exits are automatic.`, state: "pending", approve_token_hash: tokens.approveHash, reject_token_hash: tokens.rejectHash,
      token_expires_at: expiresAt.toISOString(), symbol: spec.base, bucket: `kraken:${pair}`, mode: "live",
      entry_order: maker ? "limit_post_only" : null,
      cancel_after_ms: maker ? p.cancel_after_bars * MINUTE_MS : null,
    }).select("id").single();
    if (error) throw new Error(error.message);
    const id = await createPendingPositionReturningId(createPendingPosition, {
      userId, tempId: worker.tempId, proposalId: row.id, strategyId: strategy.id, venue: "kraken", mode: "live", pair, symbol: spec.base,
      stop: plan.stop, target: plan.target, breakoutHigh: null, params: exitPlan, features, strategyParams: p,
    });
    commitToBudget(input.budget, asset, `kraken:${pair}`, costUsd * 100);
    openWorstUsd += worstCaseUsd({ qty: size.qty, entry: plan.entry, stop: plan.stop, feeRate: DEFAULT_TAKER_RATE });
    if (freeUsd !== null) freeUsd = Math.max(0, freeUsd - costUsd);
    busy.add(pair);
    positionId = id;
    m = { ...m, state: "entry_pending", setup: null, reason: `live buy proposed at ${plan.entry}` };
    out.proposed += 1;
    await saveState(userId, strategy.id, pair, execution, m, positionId, `${strategy.id}:${pair}:${signal.barT}`);
    if (input.emailing && input.approvalEmail) {
      const mail = buildProposalEmail({
        question: `Buy ${pair} spot on Kraken (${label})`, expiresIso: null, outcome: null, unitLabel: pair, limitCents, shares: size.qty,
        modelCents: plan.target * 100, venueCents: plan.entry * 100, edgePoints: ((plan.target - plan.entry) / plan.entry) * 100,
        floorPoints: 0, floorBound: "strategy", strategyName: strategy.name, ruleNumber: ruleIndex + 1, tempId: worker.tempId,
        rationale: signal.trigger, approveUrl: `${input.origin}/approve/${tokens.approveToken}`, rejectUrl: `${input.origin}/reject/${tokens.rejectToken}`,
        deadlineUtc: expiresAt.toISOString(),
      });
      await sendProposalEmail({ to: input.approvalEmail, ...mail });
    }
    if (input.automatic) {
      const { autoDecide } = await import("@/lib/approval.functions");
      const decided = await autoDecide(row.id, userId);
      out.notes.push(`placed automatically: ${pair}: ${decided.headline}`);
    }
    pushEvent("proposed", input.automatic ? `kraken live: ${label} entry decided automatically` : `kraken live: ${label} entry waiting on your decision`, row.id);
    input.checklist.push(`${head}: live buy proposed: ${signal.trigger}; ${size.line} ✓`);
  }
  return out;
}

type HedgePassRegime = import("@/domain/dealer-gamma").Regime | "flow";

async function createPendingPositionReturningId(
  create: typeof import("@/lib/positions.server").createPendingPosition,
  args: Parameters<typeof import("@/lib/positions.server").createPendingPosition>[0],
): Promise<string | null> {
  await create(args);
  const db = await admin();
  const { data } = await db.from("positions").select("id").eq("proposal_id", args.proposalId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  return data?.id ?? null;
}

async function claimBars(userId: string, strategyId: string, pair: string, mode: "paper" | "live", read: number | null, next: number): Promise<boolean> {
  const db = await admin();
  const at = new Date(next).toISOString();
  if (read === null) {
    const { data: existing } = await db.from("hedge_point_state").select("last_bar_at").eq("user_id", userId).eq("strategy_id", strategyId).eq("pair", pair).eq("mode", mode).maybeSingle();
    if (!existing) {
      const { error } = await db.from("hedge_point_state").insert({ user_id: userId, strategy_id: strategyId, pair, mode, last_bar_at: at });
      return !error;
    }
    if (existing.last_bar_at !== null) return false;
    const { data } = await db.from("hedge_point_state").update({ last_bar_at: at }).eq("user_id", userId).eq("strategy_id", strategyId).eq("pair", pair).eq("mode", mode).is("last_bar_at", null).select("pair");
    return (data ?? []).length > 0;
  }
  const { data } = await db
    .from("hedge_point_state")
    .update({ last_bar_at: at })
    .eq("user_id", userId)
    .eq("strategy_id", strategyId)
    .eq("pair", pair)
    .eq("mode", mode)
    .eq("last_bar_at", new Date(read).toISOString())
    .select("pair");
  return (data ?? []).length > 0;
}

async function saveState(userId: string, strategyId: string, pair: string, mode: "paper" | "live", m: HedgeMachine, positionId: string | null, entryKey?: string): Promise<void> {
  const db = await admin();
  await db.from("hedge_point_state").upsert({
    user_id: userId, strategy_id: strategyId, pair, mode, state: m.state, setup: (m.setup ?? null) as never,
    last_bar_at: m.lastBarT === null ? null : new Date(m.lastBarT).toISOString(),
    cooldown_until: m.cooldownUntil === null ? null : new Date(m.cooldownUntil).toISOString(),
    position_id: positionId, last_reason: m.reason.slice(0, 400), updated_at: new Date().toISOString(),
    ...(entryKey ? { entry_key: entryKey } : {}),
  }, { onConflict: "user_id,strategy_id,pair,mode" });
}
