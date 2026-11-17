import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";

/**
 * Read-only views of the holder's own paper tournament and Playbook. Reads run
 * as the holder (RLS: own rows only). Nothing here writes or trades.
 */

/** The holder's own prediction-market opt-in (profiles has no browser grant; read server-side with an owner filter). */
async function predictionOn(userId: string): Promise<boolean> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { data } = await db.from("profiles").select("prediction_markets_on").eq("id", userId).maybeSingle();
  return data?.prediction_markets_on === true;
}

const num = (v: unknown) => (v === null || v === undefined ? NaN : Number(v));
const r2 = (v: number) => Math.round(v * 100) / 100;

async function pageAll<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let p = 0; p < 20; p++) {
    const { data, error } = await q(p * 1000, p * 1000 + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export const readPaperTournament = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }) => {
    const { candidateStats, gateStatus, realAccountView, freeCashUsd, agentMayTrade } = await import("@/domain/paper-tournament");
    const { monteCarlo } = await import("@/domain/probability");
    const sb = context.supabase;
    const now = Date.now();
    const { data: acct } = await sb.from("paper_accounts").select("*").eq("user_id", context.userId).maybeSingle();
    const predictionMarketsOn = await predictionOn(context.userId);
    if (!acct) return { account: null, candidates: [], log: [], fills: [], now, predictionMarketsOn };
    const [cands, trades, logRows] = await Promise.all([
      sb.from("paper_tournament_candidates").select("*").eq("user_id", context.userId).order("created_at"),
      pageAll((a, b) => sb.from("paper_tournament_trades").select("id,candidate_id,venue,instrument,side,status,signal_at,placed_at,opened_at,closed_at,net_usd,cost_usd,entry_fee_usd,entry_price,exit_price,exit_reason,limit_price,qty,entry_fill,exit_fill").eq("user_id", context.userId).order("created_at").range(a, b)),
      sb.from("paper_tournament_log").select("at,kind,detail,candidate_id").eq("user_id", context.userId).order("at", { ascending: false }).limit(200),
    ]);
    const candidates = (cands.data ?? []).map((c) => {
      const mine = trades.filter((t) => t.candidate_id === c.id);
      const closed = mine.filter((t) => t.status === "closed").map((t) => ({ openedAt: Date.parse(t.opened_at ?? t.placed_at), closedAt: Date.parse(t.closed_at!), netUsd: num(t.net_usd) }));
      const committed = mine.reduce((a, t) => a + (t.status === "pending" ? num(t.cost_usd) : t.status === "open" ? num(t.cost_usd) + num(t.entry_fee_usd) : 0), 0);
      const budget = num(c.initial_budget_usd);
      const stats = candidateStats(closed, budget, Date.parse(c.started_at), now);
      const pLoss90 = stats.trades >= 50 ? monteCarlo(closed.map((t) => ({ pair: c.id, openedAt: t.openedAt, closedAt: t.closedAt, pnlUsd: t.netUsd })), { startEquityUsd: budget, floorUsd: budget / 2, resamples: 1000, seed: 7 }).pLoss90 : null;
      const gate = gateStatus({ stats, trades: closed, budgetUsd: budget, stakeUsd: num(c.stake_usd), startedAt: Date.parse(c.started_at), now, pLoss90 });
      let eq = 0;
      const curve = [...closed].sort((a, b) => a.closedAt - b.closedAt).map((t) => ({ t: t.closedAt, v: r2((eq += t.netUsd)) }));
      return {
        id: c.id, name: c.name, strategy: c.strategy, venue: c.venue, category: c.category, origin: c.origin, status: c.status,
        initialBudgetUsd: budget, budgetUsd: num(c.budget_usd), stakeUsd: num(c.stake_usd), startedAt: c.started_at, retiredAt: c.retired_at, retiredReason: c.retired_reason,
        configKey: c.config_key, sourceRef: c.source_ref, config: c.config,
        off: c.status === "running" && !agentMayTrade(c.category, predictionMarketsOn),
        stats, pLoss90, gate: { state: gate.state, label: gate.label, reasons: gate.reasons },
        realAccount: realAccountView(stats.maxDrawdownUsd, num(c.stake_usd)),
        open: mine.filter((t) => t.status === "open").length, pending: mine.filter((t) => t.status === "pending").length, missed: mine.filter((t) => t.status === "missed").length,
        freeCashUsd: freeCashUsd(num(c.budget_usd), stats.netUsd, committed), committedUsd: r2(committed), curve,
      };
    });
    const realised = candidates.reduce((a, c) => a + c.stats.netUsd, 0);
    const totalUsd = r2(num(acct.reserve_usd) + candidates.reduce((a, c) => a + c.budgetUsd + c.stats.netUsd, 0));
    const fills = [...trades]
      .filter((t) => t.status !== "pending" || t.limit_price !== null)
      .sort((a, b) => Date.parse(b.closed_at ?? b.opened_at ?? b.placed_at) - Date.parse(a.closed_at ?? a.opened_at ?? a.placed_at))
      .slice(0, 30)
      .map((t) => ({
        id: t.id, candidate: candidates.find((c) => c.id === t.candidate_id)?.name ?? "", venue: t.venue, instrument: t.instrument, side: t.side, status: t.status,
        at: t.closed_at ?? t.opened_at ?? t.placed_at, entryPrice: t.entry_price === null ? null : num(t.entry_price), exitPrice: t.exit_price === null ? null : num(t.exit_price),
        limitPrice: t.limit_price === null ? null : num(t.limit_price), qty: t.qty === null ? null : num(t.qty), costUsd: t.cost_usd === null ? null : num(t.cost_usd),
        netUsd: t.net_usd === null ? null : num(t.net_usd), exitReason: t.exit_reason, entryFill: t.entry_fill, exitFill: t.exit_fill,
      }));
    return {
      account: { startingUsd: num(acct.starting_usd), reserveUsd: num(acct.reserve_usd), startedAt: acct.started_at, lastTickAt: acct.last_tick_at, totalUsd, realisedUsd: r2(realised) },
      candidates, log: logRows.data ?? [], fills, now, predictionMarketsOn,
    };
  });

export const readPlaybook = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }) => {
    const sb = context.supabase;
    const [entries, signals, checks, trades, proposals] = await Promise.all([
      sb.from("playbook_entries").select("*").eq("user_id", context.userId).order("passed_at", { ascending: false }),
      sb.from("playbook_signals").select("*").eq("user_id", context.userId).order("at", { ascending: false }).limit(200),
      sb.from("playbook_checks").select("entry_id,at,verdict,status_before,status_after,reasons").eq("user_id", context.userId).order("at", { ascending: false }).limit(500),
      sb.from("paper_tournament_trades").select("playbook_entry_id,status,net_usd").eq("user_id", context.userId).not("playbook_entry_id", "is", null),
      // Live proposals made from Playbook matches, with the venue order once placed.
      sb.from("proposals")
        .select("id,playbook_entry_id,question,pair,state,limit_cents,size,filled_size,avg_fill_cents,fee_cents,venue_order_id,order_id,decided_at,decided_via,created_at,error,token_expires_at")
        .eq("user_id", context.userId)
        .eq("mode", "live")
        .not("playbook_entry_id", "is", null)
        .order("created_at", { ascending: false })
        .limit(50),
    ]);
    const { agentMayTrade } = await import("@/domain/paper-tournament");
    const predictionMarketsOn = await predictionOn(context.userId);
    return {
      predictionMarketsOn,
      entries: (entries.data ?? []).map((e) => {
        const mine = (trades.data ?? []).filter((t) => t.playbook_entry_id === e.id && t.status === "closed");
        const net = mine.reduce((a, t) => a + num(t.net_usd), 0);
        return {
          ...e,
          off: !agentMayTrade(e.category, predictionMarketsOn),
          forward: { trades: mine.length, netUsd: r2(net), wins: mine.filter((t) => num(t.net_usd) > 0).length },
          lastSignal: (signals.data ?? []).find((s) => s.entry_id === e.id) ?? null,
          lastCheck: (checks.data ?? []).find((c) => c.entry_id === e.id) ?? null,
        };
      }),
      signals: signals.data ?? [],
      liveProposals: (proposals.data ?? []).map((p) => ({
        ...p,
        entryName: (entries.data ?? []).find((e) => e.id === p.playbook_entry_id)?.name ?? "Playbook entry",
      })),
    };
  });
