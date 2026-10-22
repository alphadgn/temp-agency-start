import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * AI risk review. Server-side only; the gateway key never reaches the browser.
 * Gate: a verified wallet that holds at least one TEMP, read on-chain now.
 * Only the caller's own records are sent, stripped of addresses, emails,
 * keys and order ids. Nothing is applied: suggestions go through the normal
 * strategy save path.
 */

export const MODEL = "openai/gpt-6-astra";
const PER_HOUR = 5;

export const reviewSchema = z.object({
  exposureSummary: z.string().min(1),
  risks: z.array(
    z.object({
      title: z.string(),
      severity: z.enum(["low", "medium", "high"]),
      evidence: z.string(),
    }),
  ),
  adjustments: z.array(
    z.object({
      setting: z.string(),
      current: z.string(),
      suggested: z.string(),
      why: z.string(),
      expectedEffect: z.string(),
      /** Set by the deterministic filter: only "holder choice" gets an Apply button. */
      label: z.enum(["holder choice", "applied by the app"]).optional(),
    }),
  ),
  dataGaps: z.array(z.string()),
  /** Suggestions the filter removed, with the reason. */
  dropped: z
    .array(z.object({ setting: z.string(), current: z.string(), suggested: z.string(), why: z.string(), expectedEffect: z.string(), reason: z.string() }))
    .default([]),
});
export type RiskReview = z.infer<typeof reviewSchema>;

export interface ReviewRecord {
  id: string;
  createdAt: string;
  tempId: number | null;
  strategyId: string | null;
  model: string;
  /** The scrubbed data the model saw, as JSON text. */
  inputSummary: string;
  review: RiskReview;
}

export const riskReviewAccess = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { holderTempCount } = await import("@/lib/holder-count.server");
    const countRead = await holderTempCount(context.supabase, context.userId);
    const since = new Date(Date.now() - 3_600_000).toISOString();
    const { count } = await context.supabase
      .from("risk_reviews")
      .select("id", { count: "exact", head: true })
      .eq("user_id", context.userId)
      .gte("created_at", since);
    return { ...countRead, allowed: !countRead.unreadable && (countRead.held ?? 0) >= 1, usedThisHour: count ?? 0, perHour: PER_HOUR };
  });

export const listRiskReviews = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ReviewRecord[]> => {
    const { data, error } = await context.supabase
      .from("risk_reviews")
      .select("id,created_at,temp_id,strategy_id,model,input_summary,review")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) throw new Error("Past reviews could not be read");
    const { filterSuggestions } = await import("@/domain/risk-review");
    return (data ?? []).flatMap((r) => {
      const parsed = reviewSchema.safeParse(r.review);
      if (!parsed.success) return [];
      // Reviews saved before the filter existed are filtered on read, from the data the model saw.
      const review = parsed.data.adjustments.every((a) => a.label !== undefined)
        ? parsed.data
        : applyFilter(parsed.data, contextFromSummary(r.input_summary), filterSuggestions);
      return [
        {
          id: r.id,
          createdAt: r.created_at,
          tempId: r.temp_id,
          strategyId: r.strategy_id,
          model: r.model,
          inputSummary: JSON.stringify(r.input_summary ?? {}, null, 2),
          review,
        },
      ];
    });
  });

type Filter = typeof import("@/domain/risk-review").filterSuggestions;
type Ctx = import("@/domain/risk-review").SuggestionContext;

function contextFromSummary(summary: unknown): Ctx {
  const s = (summary ?? {}) as { strategy?: { rules?: unknown; kind?: string } | null; account?: { automatic?: boolean | null; liveEnabled?: boolean | null } };
  const rules = Array.isArray(s.strategy?.rules) ? (s.strategy!.rules as Record<string, unknown>[]) : [];
  return { rules, automatic: s.account?.automatic ?? null, liveEnabled: s.account?.liveEnabled ?? null, spot: true };
}

function applyFilter(review: RiskReview, ctx: Ctx, filter: Filter): RiskReview {
  const out = filter(review.adjustments, ctx);
  return { ...review, adjustments: out.kept, dropped: [...review.dropped, ...out.dropped] };
}

const ORDER_KEYS = new Set(["orderId", "tradeId", "order_id", "venue_order_id", "txid", "userref", "address", "email", "approval_email", "positionId", "proposalId"]);

function scrub(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) if (!ORDER_KEYS.has(k)) out[k] = scrub(val);
    return out;
  }
  if (typeof v === "string") return v.replace(/0x[a-fA-F0-9]{40}/g, "[address]").replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]");
  return v;
}

export const runRiskReview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        tempId: z.number().int().nullable(),
        strategyId: z.string().uuid().nullable(),
        notes: z.string().max(2000).default(""),
      })
      .parse(d),
  )
  .handler(async ({ context, data: input }): Promise<{ ok: true; record: ReviewRecord } | { ok: false; error: string }> => {
    const { supabase, userId } = context;
    const { holderTempCount } = await import("@/lib/holder-count.server");
    const countRead = await holderTempCount(supabase, userId);
    if (countRead.unreadable) return { ok: false, error: "Couldn't verify holdings right now. Retry shortly." };
    if ((countRead.held ?? 0) < 1) return { ok: false, error: "Risk review is for wallet holders: link a wallet that holds at least one TEMP." };

    const since = new Date(Date.now() - 3_600_000).toISOString();
    const { count } = await supabase
      .from("risk_reviews")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .gte("created_at", since);
    if ((count ?? 0) >= PER_HOUR) return { ok: false, error: `Limit reached: ${PER_HOUR} reviews per hour. Try again later.` };

    // Assemble the caller's own data. RLS scopes every read to them.
    const from30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const strategyQ = input.strategyId
      ? supabase.from("strategies").select("name,params,armed,mode,source,kind").eq("id", input.strategyId).maybeSingle()
      : supabase.from("strategies").select("name,params,armed,mode,source,kind").eq("armed", true).limit(1).maybeSingle();
    let evQ = supabase.from("employment_events").select("temp_id,at,type,payload").gte("at", from30).order("at", { ascending: false }).limit(1000);
    if (input.tempId !== null) evQ = evQ.eq("temp_id", input.tempId);
    let propQ = supabase
      .from("proposals")
      .select("temp_id,venue,pair,mode,state,limit_cents,size,filled_size,avg_fill_cents,fee_cents,edge_points,decided_via,created_at")
      .gte("created_at", from30)
      .order("created_at", { ascending: false })
      .limit(200);
    if (input.tempId !== null) propQ = propQ.eq("temp_id", input.tempId);
    let posQ = supabase
      .from("positions")
      .select("temp_id,venue,mode,side,pair,status,entry_price,stop_price,target_price,remaining_qty,protective_order_id,protective_price,opened_at,params")
      .in("status", ["pending_entry", "open"]);
    if (input.tempId !== null) posQ = posQ.eq("temp_id", input.tempId);
    const [strategy, events, proposals, profile, auto, assignments, positions] = await Promise.all([
      strategyQ,
      evQ,
      propQ,
      supabase.from("profiles").select("trading_state,automatic,live_enabled").eq("id", userId).maybeSingle(),
      supabase.from("automation_settings").select("enabled,interval_minutes,mode,venue").eq("user_id", userId).maybeSingle(),
      supabase.from("assignments").select("temp_id,job,venue,mode,active").eq("user_id", userId).eq("active", true),
      posQ,
    ]);

    const { PRODUCT_RULES, UNITS_GLOSSARY, FEE_SCHEDULE, refusalBreakdown } = await import("@/domain/risk-review");
    const { DEFAULT_TAKER_RATE, roundTripCostPct, takeProfitShortfall } = await import("@/domain/fees");
    const { unrealisedUsd, shortUnrealisedUsd } = await import("@/domain/exits");
    const { symbolCapUsd, bucketCapUsd, effectiveDailyCapUsd } = await import("@/domain/desk-run");
    const { slippageBps, maxSpreadBpsOf, spotIndicatorsOf, strategyRuleSchema } = await import("@/domain/strategy");

    const evs = events.data ?? [];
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
    const refusals = evs
      .filter((e) => e.type === "cap_refused")
      .map((e) => {
        const p = (e.payload ?? {}) as { detail?: unknown; ruleIndex?: unknown };
        return { detail: typeof p.detail === "string" ? p.detail : "", ruleIndex: typeof p.ruleIndex === "number" ? p.ruleIndex : null };
      });
    const props = proposals.data ?? [];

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
              ? shortUnrealisedUsd({ remainingQty: Number(p.remaining_qty), entry }, mark, DEFAULT_TAKER_RATE)
              : unrealisedUsd({ remainingQty: Number(p.remaining_qty), entry }, mark, DEFAULT_TAKER_RATE);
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
        roundTripCostPct: Math.round(roundTripCostPct(slippageBps(r)) * 100) / 100,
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
        realisedUsd: Math.round(realised * 100) / 100,
        maxDrawdownUsd: Math.round(drawdown * 100) / 100,
        unrealisedUsd: openPositions.reduce((s, p) => s + (typeof p.unrealisedUsd === "number" ? p.unrealisedUsd : 0), 0),
        unrealisedNote: openPositions.some((p) => typeof p.unrealisedUsd !== "number") ? "some open positions have no live price and are excluded" : "every open position is marked at Kraken's public bid",
        capRefusals: refusals.length,
        capRefusalsByRuleAndReason: refusalBreakdown(refusals),
        decisions: countType("decision") + countType("decision_logged"),
        eventCounts: Object.fromEntries([...new Set(evs.map((e) => e.type))].map((t) => [t, countType(t)])),
        proposals: props.slice(0, 60),
        openProposals: props.filter((p) => ["pending", "approved", "placing", "placed", "resting"].includes(p.state)).length,
      },
      productRules: PRODUCT_RULES,
      feeSchedule: FEE_SCHEDULE,
      unitsGlossary: UNITS_GLOSSARY,
      holderNotes: input.notes.trim() || null,
    };
    const scrubbed = scrub(dataSeen) as Record<string, unknown>;

    const apiKey = process.env["LOVABLE_API_KEY"];
    if (!apiKey) return { ok: false, error: "The AI service is not configured on this project." };

    const system = [
      "You are a trading risk reviewer for a buy-only spot trading agent. Use ONLY the JSON data given.",
      "Cite the actual numbers from the data as evidence. Never invent figures. If something is missing, list it in dataGaps.",
      "Read productRules, unitsGlossary, feeSchedule and effectiveCaps before judging: stops, take-profits and native stop orders exist; spot fields are % or bp, prediction fields are cents and do not apply to spot.",
      "Settings you may suggest changing are spot rule fields such as max_stake_usd, daily_cap_usd, max_open_positions, spot_edge_floor_points, stop_loss_pct, take_profit_pct, trailing_stop_pct, slippage_bps, max_spread_bps, min_liquidity_usd. Automatic mode was confirmed by the holder; do not suggest turning it off.",
      'Reply with a single JSON object, no prose, exactly: {"exposureSummary": string, "risks": [{"title": string, "severity": "low"|"medium"|"high", "evidence": string}], "adjustments": [{"setting": string, "current": string, "suggested": string, "why": string, "expectedEffect": string}], "dataGaps": [string]}',
    ].join("\n");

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
        model: provider.responses(MODEL),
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

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await supabaseAdmin
      .from("risk_reviews")
      .insert({
        user_id: userId,
        temp_id: input.tempId,
        strategy_id: input.strategyId,
        model: MODEL,
        input_summary: scrubbed as never,
        review: parsed as never,
      })
      .select("id,created_at")
      .single();
    if (error) return { ok: false, error: "The review was produced but could not be saved." };
    return {
      ok: true,
      record: {
        id: row.id,
        createdAt: row.created_at,
        tempId: input.tempId,
        strategyId: input.strategyId,
        model: MODEL,
        inputSummary: JSON.stringify(scrubbed, null, 2),
        review: parsed,
      },
    };
  });
