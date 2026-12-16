import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { applyFilter, reviewSchema, scrub, type RiskReview } from "@/domain/risk-review";

/**
 * Builds one AI risk review for one holder: reads only that holder's rows
 * (explicit owner filter on every read, so it is also safe with the service
 * client), adds the product rules, units, fees, open positions, balances and
 * cap-refusal breakdown, asks the model, and filters every suggestion. Saves
 * nothing; the caller decides whether to store it.
 */
export async function reviewFor(
  supabase: SupabaseClient<Database>,
  userId: string,
  input: { tempId: number | null; strategyId: string | null; notes: string },
): Promise<{ ok: true; scrubbed: Record<string, unknown>; review: RiskReview; model: string } | { ok: false; error: string }> {
  // Assemble the caller's own data. RLS scopes every read to them.
  const from30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const strategyQ = input.strategyId
    ? supabase.from("strategies").select("name,params,armed,mode,source,kind").eq("user_id", userId).eq("id", input.strategyId).maybeSingle()
    : supabase.from("strategies").select("name,params,armed,mode,source,kind").eq("user_id", userId).eq("armed", true).limit(1).maybeSingle();
  // The record minus the two high-volume types (desk runs and cap refusals), so
  // fills, placements and decisions are never pushed out by a 1,000-row cap.
  // Those two are counted and paged separately below.
  let evQ = supabase.from("employment_events").select("temp_id,at,type,payload").eq("user_id", userId).gte("at", from30).not("type", "in", "(desk_run,cap_refused)").order("at", { ascending: false }).limit(1000);
  if (input.tempId !== null) evQ = evQ.eq("temp_id", input.tempId);
  let runQ = supabase.from("employment_events").select("id", { count: "exact", head: true }).eq("user_id", userId).gte("at", from30).eq("type", "desk_run");
  if (input.tempId !== null) runQ = runQ.eq("temp_id", input.tempId);
  const { fetchAllPages } = await import("@/lib/paged");
  const refusalRowsP = fetchAllPages<{ payload: unknown }>((a, b) => {
    let q = supabase.from("employment_events").select("payload").eq("user_id", userId).gte("at", from30).eq("type", "cap_refused").order("at", { ascending: false }).range(a, b);
    if (input.tempId !== null) q = q.eq("temp_id", input.tempId);
    return q;
  }, 20_000).catch(() => [] as { payload: unknown }[]);
  // Closed trades: the positions folded from the venue's own fills.
  let closedQ = supabase
    .from("positions")
    .select("temp_id,venue,mode,side,pair,entry_price,opened_qty,realised_usd,close_reason,opened_at,closed_at")
    .eq("user_id", userId)
    .eq("status", "closed")
    .gte("closed_at", from30)
    .order("closed_at", { ascending: false })
    .limit(500);
  if (input.tempId !== null) closedQ = closedQ.eq("temp_id", input.tempId);
  let propQ = supabase
    .from("proposals")
    .select("temp_id,venue,pair,mode,state,limit_cents,size,filled_size,avg_fill_cents,fee_cents,edge_points,decided_via,created_at")
    .eq("user_id", userId)
    .gte("created_at", from30)
    .order("created_at", { ascending: false })
    .limit(200);
  if (input.tempId !== null) propQ = propQ.eq("temp_id", input.tempId);
  let posQ = supabase
    .from("positions")
    .select("temp_id,venue,mode,side,pair,status,entry_price,stop_price,target_price,remaining_qty,protective_order_id,protective_price,opened_at,params")
    .eq("user_id", userId)
    .in("status", ["pending_entry", "open"]);
  if (input.tempId !== null) posQ = posQ.eq("temp_id", input.tempId);
  const [strategy, events, proposals, profile, auto, assignments, positions, deskRuns, refusalRows, closed] = await Promise.all([
    strategyQ,
    evQ,
    propQ,
    supabase.from("profiles").select("trading_state,automatic,live_enabled").eq("id", userId).maybeSingle(),
    supabase.from("automation_settings").select("enabled,interval_minutes,mode,venue").eq("user_id", userId).maybeSingle(),
    supabase.from("assignments").select("temp_id,job,venue,mode,active").eq("user_id", userId).eq("active", true),
    posQ,
    runQ,
    refusalRowsP,
    closedQ,
  ]);

  const { PRODUCT_RULES, UNITS_GLOSSARY, feeScheduleFor, refusalBreakdown, roundForReview } = await import("@/domain/risk-review");
  // The holder's own Kraken fee tier (TradeVolume); the published estimate when it cannot be read.
  const { holderTakerRate } = await import("@/lib/fee-tier.server");
  const { makerRateFor } = await import("@/domain/fee-tier");
  const fee = await holderTakerRate(userId).catch(() => null);
  const { DEFAULT_TAKER_RATE, roundTripCostPct, takeProfitShortfall } = await import("@/domain/fees");
  const { unrealisedUsd, shortUnrealisedUsd } = await import("@/domain/exits");
  const { symbolCapUsd, bucketCapUsd, effectiveDailyCapUsd } = await import("@/domain/desk-run");
  const { slippageBps, maxSpreadBpsOf, spotIndicatorsOf, strategyRuleSchema } = await import("@/domain/strategy");

  const evs = events.data ?? [];
  const { closedTradesFor } = await import("@/lib/trade-features.read.server");
  const { whatsWorking, historySuggestion } = await import("@/domain/trade-features");
  const history = whatsWorking(await closedTradesFor(supabase, userId));
  // Venue and paper fills: one stored shape (FillPayload), written only by recordFills.
  const fills = evs.filter((e) => e.type === "fill").map((e) => ({ at: e.at, temp: e.temp_id, ...(e.payload as object) }));
  let realised = 0;
  let peak = 0;
  let drawdown = 0;
  for (const f of [...fills].reverse()) {
    realised += Number((f as { realisedUsd?: number }).realisedUsd ?? 0);
    peak = Math.max(peak, realised);
    drawdown = Math.max(drawdown, peak - realised);
  }
  const countType = (t: string) => evs.filter((e) => e.type === t).length;
  const fillBy = (k: "mode" | "venue" | "side") =>
    Object.fromEntries([...new Set(fills.map((f) => String((f as Record<string, unknown>)[k] ?? "unknown")))].map((v) => [v, fills.filter((f) => String((f as Record<string, unknown>)[k] ?? "unknown") === v).length]));
  const refusals = refusalRows
    .map((e) => {
      const p = (e.payload ?? {}) as { detail?: unknown; ruleIndex?: unknown };
      return { detail: typeof p.detail === "string" ? p.detail : "", ruleIndex: typeof p.ruleIndex === "number" ? p.ruleIndex : null };
    });
  const props = proposals.data ?? [];
  const closedTrades = (closed.data ?? []).map((p) => ({
    temp: p.temp_id,
    venue: p.venue,
    mode: p.mode,
    side: p.side,
    pair: p.pair,
    entry: p.entry_price,
    qty: p.opened_qty,
    realisedUsd: p.realised_usd === null ? null : Number(p.realised_usd),
    closeReason: p.close_reason,
    openedAt: p.opened_at,
    closedAt: p.closed_at,
  }));

  // Open positions with a live mark (Kraken public bid); no price = excluded, never guessed.
  const { spotMarkCents } = await import("@/lib/kraken-board.server");
  const openPositions = await Promise.all(
    (positions.data ?? []).map(async (p) => {
      const markCents = await spotMarkCents(p.pair).catch(() => null);
      const mark = markCents === null ? null : markCents / 100;
      const entry = p.entry_price ?? null;
      const u =
        entry === null
          ? null
          : p.side === "short"
            ? shortUnrealisedUsd({ remainingQty: Number(p.remaining_qty), entry }, mark, fee?.rate ?? DEFAULT_TAKER_RATE)
            : unrealisedUsd({ remainingQty: Number(p.remaining_qty), entry }, mark, fee?.rate ?? DEFAULT_TAKER_RATE);
      return {
        temp: p.temp_id,
        venue: p.venue,
        mode: p.mode,
        side: p.side,
        pair: p.pair,
        status: p.status,
        entry,
        stop: p.stop_price,
        target: p.target_price,
        remainingQty: p.remaining_qty,
        protectiveStopAtVenue: p.protective_order_id !== null,
        protectiveStopPrice: p.protective_price,
        liveMark: mark,
        unrealisedUsd: u === null ? "excluded: no live price" : Math.round(u * 100) / 100,
        openedAt: p.opened_at,
      };
    }),
  );

  // Account equity and free cash, read from the venue (the same reader as every screen).
  const { supabaseAdmin: admin } = await import("@/integrations/supabase/client.server");
  const { readVenueFunds } = await import("@/lib/funds.server");
  const kraken = await readVenueFunds(admin, userId, "kraken").catch(() => null);
  const account = {
    tradingState: profile.data?.trading_state ?? null,
    automatic: profile.data?.automatic ?? null,
    liveEnabled: profile.data?.live_enabled ?? null,
    authority: profile.data?.automatic ? "automatic, confirmed by the holder in Go live (server places within caps)" : "holder approves every order",
    kraken: kraken
      ? { connected: kraken.connected, equityUsd: kraken.totalUsd, cashUsd: kraken.balanceUsd, committedUsd: kraken.committedUsd, availableUsd: kraken.availableUsd, note: kraken.reason }
      : "not read",
  };

  const rawRules = ((strategy.data?.params as { rules?: unknown } | null)?.rules ?? []) as unknown[];
  const rules = rawRules.flatMap((r) => {
    const parsed = strategyRuleSchema.safeParse(r);
    return parsed.success ? [parsed.data] : [];
  });
  const effectiveCaps = rules.map((r, i) => {
    const day = effectiveDailyCapUsd(r.daily_cap_usd, kraken?.availableUsd ?? null, 0);
    const ind = spotIndicatorsOf(r);
    return {
      rule: i + 1,
      asset: r.asset,
      perCoinCapUsd: symbolCapUsd(r),
      perPairCapUsd: bucketCapUsd(r),
      dailyCapUsd: day.limitedByBalance ? `${day.usd} (limited by balance; written cap ${r.daily_cap_usd})` : day.usd,
      maxSpreadBps: maxSpreadBpsOf(r),
      roundTripCostPct: Math.round(roundTripCostPct(slippageBps(r), fee?.rate) * 100) / 100,
      takeProfitClearsCosts: takeProfitShortfall(r.take_profit_pct, slippageBps(r)) === null,
      mean: `${ind.meanBars} candles of ${ind.intervalMinutes} minutes`,
      rsiPeriod: ind.rsiPeriod,
    };
  });

  const dataSeen = {
    tempId: input.tempId,
    strategy: strategy.data ? { name: strategy.data.name, kind: strategy.data.kind, armed: strategy.data.armed, mode: strategy.data.mode, rules: rawRules.length > 0 ? rawRules : strategy.data.params } : null,
    effectiveCaps,
    account,
    schedule: auto.data ?? null,
    assignments: assignments.data ?? [],
    openPositions,
    last30Days: {
      fills: fills.slice(0, 100),
      fillCount: fills.length,
      fillsBy: { mode: fillBy("mode"), venue: fillBy("venue"), side: fillBy("side") },
      placedEvents: countType("placed"),
      proposalsWithFills: props.filter((p) => Number(p.filled_size ?? 0) > 0).length,
      closedTrades: {
        count: closedTrades.length,
        realisedUsd: closedTrades.reduce((n, t) => n + (t.realisedUsd ?? 0), 0),
        source: "positions closed in the last 30 days, folded from the venue's own fills",
        trades: closedTrades,
      },
      realisedUsd: Math.round(realised * 100) / 100,
      maxRealisedDrawdownUsd: Math.round(drawdown * 100) / 100,
      drawdownNote: "realised P&L only; open positions are listed in openPositions with their live mark",
      unrealisedUsd: openPositions.reduce((s, p) => s + (typeof p.unrealisedUsd === "number" ? p.unrealisedUsd : 0), 0),
      unrealisedNote: openPositions.some((p) => typeof p.unrealisedUsd !== "number") ? "some open positions have no live price and are excluded" : "every open position is marked at Kraken's public bid",
      capRefusals: refusals.length,
      capRefusalsByRuleAndReason: refusalBreakdown(refusals),
      deskRuns: deskRuns.count ?? 0,
      decisions: {
        proposalsDecided: props.filter((p) => p.decided_via !== null).length,
        byWho: Object.fromEntries([...new Set(props.flatMap((p) => (p.decided_via ? [p.decided_via] : [])))].map((v) => [v, props.filter((p) => p.decided_via === v).length])),
        approvedEvents: countType("approved"),
        rejectedEvents: countType("rejected"),
        decisionLogEvents: countType("decision") + countType("decision_logged"),
      },
      eventCounts: {
        ...Object.fromEntries([...new Set(evs.map((e) => e.type))].map((t) => [t, countType(t)])),
        desk_run: deskRuns.count ?? 0,
        cap_refused: refusals.length,
      },
      proposals: props.slice(0, 60),
      openProposals: props.filter((p) => ["pending", "approved", "placing", "placed", "resting"].includes(p.state)).length,
    },
    tradeHistory: {
      note: "Closed trades with the indicator values stored at entry, grouped by bucket (paper and live). Fewer than 20 closed trades is too few to judge a bucket.",
      ...history,
    },
    productRules: PRODUCT_RULES,
    feeSchedule: feeScheduleFor(
      fee?.source === "kraken_tier" && fee.tier
        ? { takerPct: Math.round(fee.rate * 10_000) / 100, makerPct: (() => { const m = makerRateFor(fee.tier, null); return m === null ? null : Math.round(m * 10_000) / 100; })(), readAtIso: fee.tier.readAtIso, volume30dUsd: fee.tier.volume30d }
        : null,
    ),
    unitsGlossary: UNITS_GLOSSARY,
    holderNotes: input.notes.trim() || null,
  };
  // Money to cents and other figures to 2 decimals before the agent reads them.
  const scrubbed = roundForReview(scrub(dataSeen)) as Record<string, unknown>;

  const apiKey = process.env["LOVABLE_API_KEY"];
  if (!apiKey) return { ok: false, error: "The AI service is not configured on this project." };

  const system = [
    "You are a trading risk reviewer for a buy-only spot trading agent. Use ONLY the JSON data given.",
    "Cite the actual numbers from the data as evidence. Never invent figures. If something is missing, list it in dataGaps.",
    "Write money in dollars to the cent ($27.94) and other numbers to 2 decimals; coin quantities may keep their digits.",
    "closedTrades is the trade history: count closed trades from it, not from fills or tradeHistory.",
    "Read productRules, unitsGlossary, feeSchedule and effectiveCaps before judging: stops, take-profits and native stop orders exist; spot fields are % or bp, prediction fields are cents and do not apply to spot.",
    "Settings you may suggest changing are spot rule fields such as max_stake_usd, daily_cap_usd, max_open_positions, spot_edge_floor_points, stop_loss_pct, take_profit_pct, trailing_stop_pct, slippage_bps, max_spread_bps, min_liquidity_usd. Automatic mode was confirmed by the holder; do not suggest turning it off.",
    'Reply with a single JSON object, no prose, exactly: {"exposureSummary": string, "risks": [{"title": string, "severity": "low"|"medium"|"high", "evidence": string}], "adjustments": [{"setting": string, "current": string, "suggested": string, "why": string, "expectedEffect": string}], "dataGaps": [string]}',
  ].join("\n");

  const model = await (await import("@/lib/ai-model.server")).resolveGptModel();
  let text: string;
  try {
    const { createOpenAI } = await import("@ai-sdk/openai");
    const { streamText } = await import("ai");
    const provider = createOpenAI({
      baseURL: "https://ai.gateway.lovable.dev/v1",
      apiKey,
      headers: { "Lovable-API-Key": apiKey, "X-Lovable-AIG-SDK": "vercel-ai-sdk" },
    });
    const result = streamText({
      model: provider.responses(model),
      system,
      prompt: JSON.stringify(scrubbed),
      maxRetries: 0,
      providerOptions: {
        openai: {
          forceReasoning: true,
          reasoningEffort: "medium",
          reasoningSummary: "auto",
          store: false,
          include: ["reasoning.encrypted_content"],
        },
      },
    });
    text = await result.text;
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    void (await import("@/lib/admin.server")).logSystemEvent("ai_gateway", false, `risk_review ${status ?? "error"}`);
    if (status === 402) return { ok: false, error: "The workspace is out of AI credits. Add credits in Settings, Plans & credits." };
    if (status === 429) return { ok: false, error: "The AI service is busy. Try again in a minute." };
    if (status === 403) return { ok: false, error: "The AI service refused this request." };
    console.error("risk review failed", { status: status ?? null });
    return { ok: false, error: "The AI review did not complete. No review was produced." };
  }

  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  let parsed: RiskReview;
  try {
    parsed = reviewSchema.parse(JSON.parse(json));
  } catch {
    return { ok: false, error: "The AI answer was not a valid review, so nothing is shown. Try again." };
  }
  // Every suggestion passes the deterministic filter before anyone sees it.
  const { filterSuggestions } = await import("@/domain/risk-review");
  parsed = applyFilter(
    parsed,
    { rules: rawRules.filter((r): r is Record<string, unknown> => typeof r === "object" && r !== null), automatic: account.automatic, liveEnabled: account.liveEnabled, spot: strategy.data?.kind !== "prediction" },
    filterSuggestions,
  );
  // One deterministic suggestion from the stored trade history (20+ closed trades,
  // a bucket that clearly underperforms). A holder choice: never applied by the app.
  const firstRule = rawRules.find((r): r is Record<string, unknown> => typeof r === "object" && r !== null) ?? {};
  const fromHistory = historySuggestion(history, {
    spot_edge_floor_points: typeof firstRule["spot_edge_floor_points"] === "number" ? (firstRule["spot_edge_floor_points"] as number) : null,
    rsi_buy_below: typeof firstRule["rsi_buy_below"] === "number" ? (firstRule["rsi_buy_below"] as number) : 30,
  });
  if (fromHistory && !parsed.adjustments.some((a) => a.setting.includes(fromHistory.setting))) {
    parsed = { ...parsed, adjustments: [...parsed.adjustments, { ...fromHistory, why: `From your trade history (deterministic, not the AI): ${fromHistory.why}`, label: "holder choice" }] };
  }
  const { tidyReview } = await import("@/domain/risk-review");
  return { ok: true, scrubbed, review: tidyReview(parsed), model };
}
