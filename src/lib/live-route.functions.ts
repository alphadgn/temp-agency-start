import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { evaluateLiveRoute, LIVE_ROUTE_ACTIVE, type LiveRouteDecision } from "@/domain/live-route";
import { checkedRouteResult } from "@/domain/robinhood-mcp";

const input = z.object({
  mode: z.enum(["kraken", "robinhood", "wallet"]),
  chain: z.enum(["robinhood_chain", "ethereum", "base", "arbitrum"]).nullable().optional(),
  type: z.enum(["spot", "margin", "options", "futures", "perpetuals"]).nullable().optional(),
  leverage: z.number().finite(),
});

export const readLiveRouteContext = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { readTradingControl } = await import("@/lib/trading-state.server");
    const control = await readTradingControl(context.userId);
    const { data: p } = await context.supabase.from("profiles").select("trading_country").eq("id", context.userId).maybeSingle();
    const { data: mine } = await context.supabase.from("live_trade_setups").select("id, live_mode, chain, trading_type, route, leverage, allowed, blocked_reasons, placed, live_xp, created_at").order("created_at", { ascending: false }).limit(10);
    try {
      const { syncTempLiveXp } = await import("@/lib/temp-live-xp.server");
      await syncTempLiveXp();
    } catch (error) {
      console.error("temp live xp sync failed", error instanceof Error ? error.name : "error");
    }
    const { data: board } = await context.supabase.rpc("live_leaderboard");
    return { tradingState: control.state, country: p?.trading_country ?? null, recent: mine ?? [], leaderboard: board ?? [], active: LIVE_ROUTE_ACTIVE };
  });

export const setTradingCountry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ country: z.string().regex(/^[A-Za-z]{2}$/) }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("profiles").update({ trading_country: data.country.toUpperCase() }).eq("id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Runs the safety gates and saves the setup. Never places an order. */
export const submitLiveRoute = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => input.parse(d))
  .handler(async ({ data, context }): Promise<LiveRouteDecision & { placed: boolean; note: string }> => {
    const { readTradingControl } = await import("@/lib/trading-state.server");
    const control = await readTradingControl(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: p } = await supabaseAdmin.from("profiles").select("trading_country").eq("id", context.userId).maybeSingle();
    const country = p?.trading_country ?? null;
    const decision = evaluateLiveRoute({ ...data, country, tradingState: control.state });
    const { requireHolder, holderEntryProblem } = await import("@/lib/holder-policy.server");
    await requireHolder(context.userId);
    const eligibility = await holderEntryProblem(context.userId, "live");
    if (eligibility) { decision.allowed = false; decision.reasons.push(eligibility); }
    const checked = checkedRouteResult(decision.allowed);
    const { error } = await supabaseAdmin.from("live_trade_setups").insert({
      user_id: context.userId, live_mode: data.mode, chain: data.chain ?? null,
      trading_type: data.type ?? null, route: decision.route ?? "incomplete", leverage: data.leverage, country,
      allowed: decision.allowed, blocked_reasons: decision.reasons, placed: checked.placed, live_xp: 0,
    });
    if (error) throw new Error("Could not save route check. No order was placed.");
    return { ...decision, ...checked };
  });
