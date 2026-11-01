import type { TradingCategoryId } from "@/domain/category-rules";
import type { HealthStatus } from "@/domain/category-health";

/**
 * The Category health agent. Run by the per-minute schedule at most every
 * RUN_EVERY_MS; reviews every armed strategy, every saved Kalshi Perps
 * strategy and every saved Kalshi event setting, and appends one report row
 * each. Reads only; it never changes a strategy or places anything.
 */

export const RUN_EVERY_MS = 6 * 60 * 60_000;

type Db = Awaited<ReturnType<typeof admin>>;
async function admin() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

interface Target {
  readonly userId: string;
  readonly ref: string;
  readonly name: string;
  readonly category: TradingCategoryId;
  readonly strategyId: string | null;
  readonly rulesTotal: number;
  readonly rulesWithStop: number;
  readonly venuePrefix: string;
  /** Candle series whose newest bar decides data freshness. */
  readonly series: readonly { pair: string; interval: number }[];
}

const SPOT_SERIES = ["XBT/USDC", "ETH/USDC", "SOL/USDC"].map((pair) => ({ pair, interval: 1 }));

async function targets(db: Db): Promise<Target[]> {
  const { categoryOfStrategy, categoryForGroup } = await import("@/domain/category-rules");
  const { strategyRuleSchema } = await import("@/domain/strategy");
  const readRules = (params: unknown) => {
    const raw = (params as { rules?: unknown } | null)?.rules;
    return (Array.isArray(raw) ? raw : []).flatMap((r) => {
      const p = strategyRuleSchema.safeParse(r);
      return p.success ? [p.data] : [];
    });
  };
  const { ruleHasStop } = await import("@/domain/stop-required");
  const { strategyDisplayName } = await import("@/domain/strategy-names");
  const out: Target[] = [];
  const { data: armed } = await db.from("strategies").select("id,user_id,name,kind,params").eq("armed", true);
  for (const s of armed ?? []) {
    const category = categoryOfStrategy(s.kind, s.params);
    const rules = s.kind === "reentry" ? readRules(s.params) : [];
    // Pullback, Short and Hedge Point always carry a structural or % stop (schema minimum).
    const total = s.kind === "reentry" ? rules.length : 1;
    const withStop = s.kind === "reentry" ? rules.filter((r) => ruleHasStop(r)).length : 1;
    out.push({ userId: s.user_id, ref: s.id, name: strategyDisplayName(s.name), category, strategyId: s.id, rulesTotal: total, rulesWithStop: withStop, venuePrefix: "kraken", series: SPOT_SERIES });
  }
  const { data: perps } = await db.from("perps_strategies").select("user_id,group_id,updated_at");
  for (const p of perps ?? []) {
    const category: TradingCategoryId = p.group_id === "crypto" ? "perps" : categoryForGroup(p.group_id);
    out.push({
      userId: p.user_id,
      ref: `perps:${p.group_id}`,
      name: `Kalshi Perps (${p.group_id})`,
      category,
      strategyId: null,
      rulesTotal: 1,
      rulesWithStop: 1,
      venuePrefix: "kalshi",
      series: p.group_id === "crypto" ? SPOT_SERIES : [],
    });
  }
  const { data: events } = await db.from("event_edge_settings").select("user_id");
  for (const e of events ?? []) {
    out.push({ userId: e.user_id, ref: "event_edge", name: "Kalshi Event Edge", category: "prediction", strategyId: null, rulesTotal: 0, rulesWithStop: 0, venuePrefix: "kalshi", series: [{ pair: "XBT/USD", interval: 60 }] });
  }
  return out;
}

async function newestBarAgeMinutes(db: Db, series: readonly { pair: string; interval: number }[], now: number): Promise<number | null> {
  if (series.length === 0) return null;
  let worst = 0;
  for (const s of series) {
    const { data } = await db.from("candles").select("open_time").eq("pair", s.pair).eq("interval_minutes", s.interval).order("open_time", { ascending: false }).limit(1);
    const t = data?.[0]?.open_time ? Date.parse(data[0].open_time) + s.interval * 60_000 : null;
    if (t === null) return null;
    worst = Math.max(worst, (now - t) / 60_000);
  }
  return Math.max(0, worst);
}

/** The holder's entire Kraken account value (cash plus priced holdings), USD; null when it cannot be read. */
async function accountValueUsd(userId: string): Promise<number | null> {
  try {
    const { loadKraken } = await import("@/lib/kraken-credentials.server");
    const { readKrakenBook } = await import("@/lib/kraken-book.server");
    const stored = await loadKraken(userId);
    if (!stored?.key) return null;
    const book = await readKrakenBook(stored.key);
    return book.ok && Number.isFinite(book.totalUsd) ? book.totalUsd : null;
  } catch {
    return null;
  }
}

export async function runCategoryHealth(now = Date.now()): Promise<{ reviewed: number; failing: number }> {
  const db = await admin();
  const { assessHealth, HEALTH_LIMITS } = await import("@/domain/category-health");
  const { categoryUsesStops } = await import("@/domain/category-rules");
  const { monteCarlo } = await import("@/domain/probability");
  const since24 = new Date(now - 24 * 3_600_000).toISOString();
  const since30 = now - 30 * 86_400_000;
  const { data: sysErr } = await db.from("system_events").select("source").eq("ok", false).gte("at", since24);
  const ageCache = new Map<string, number | null>();
  const accountCache = new Map<string, number | null>();
  const rows: { run_at: string; category: string; user_id: string; strategy_ref: string; strategy_name: string; status: HealthStatus; numbers: never; reasons: never }[] = [];
  const runAt = new Date(now).toISOString();
  for (const t of await targets(db)) {
    let open = 0, unprotected = 0, closed30 = 0, realised30 = 0, wins30 = 0, exitErrors = 0;
    const trades: { pair: string; pnlUsd: number; openedAt: number; closedAt: number }[] = [];
    if (t.strategyId) {
      const { data: pos } = await db
        .from("positions")
        .select("pair,status,mode,protective_order_id,realised_usd,opened_at,closed_at,exit_failures,protection_failures")
        .eq("user_id", t.userId)
        .eq("strategy_id", t.strategyId)
        .order("created_at", { ascending: false })
        .limit(1000);
      for (const p of pos ?? []) {
        if (p.status === "open" || p.status === "pending_entry") {
          open++;
          if (p.status === "open" && p.mode === "live" && !p.protective_order_id) unprotected++;
          if ((p.exit_failures ?? 0) > 0 || (p.protection_failures ?? 0) > 0) exitErrors++;
        } else if (p.closed_at && p.realised_usd !== null) {
          const closedAt = Date.parse(p.closed_at);
          const pnl = Number(p.realised_usd);
          trades.push({ pair: p.pair, pnlUsd: pnl, openedAt: p.opened_at ? Date.parse(p.opened_at) : closedAt, closedAt });
          if (closedAt >= since30) {
            closed30++;
            realised30 += pnl;
            if (pnl > 0) wins30++;
          }
        }
      }
    }
    if (!accountCache.has(t.userId)) accountCache.set(t.userId, await accountValueUsd(t.userId));
    const accountUsd = accountCache.get(t.userId) ?? null;
    // Chance of losing 8.5%+ of the entire account value, only when that value is known.
    const mc = accountUsd !== null && accountUsd > 0
      ? monteCarlo(trades, { startEquityUsd: accountUsd, floorUsd: accountUsd * (1 - HEALTH_LIMITS.accountLossShare), resamples: 2000, seed: 7 })
      : null;
    const key = JSON.stringify(t.series);
    if (!ageCache.has(key)) ageCache.set(key, await newestBarAgeMinutes(db, t.series, now));
    const dataAge = ageCache.get(key) ?? null;
    const venueErrors = (sysErr ?? []).filter((e) => e.source.toLowerCase().startsWith(t.venuePrefix)).length + exitErrors;
    const input = {
      category: t.category,
      stopRequired: categoryUsesStops(t.category),
      rulesTotal: t.rulesTotal,
      rulesWithStop: t.rulesWithStop,
      openPositions: open,
      openUnprotected: unprotected,
      closed30,
      realised30Usd: Math.round(realised30 * 100) / 100,
      wins30,
      accountUsd: accountUsd === null ? null : Math.round(accountUsd * 100) / 100,
      mcAccountLoss: mc?.pFloor90 ?? null,
      mcSample: trades.length,
      dataAgeMinutes: dataAge === null ? null : Math.round(dataAge),
      needsData: true,
      venueErrors24h: venueErrors,
    };
    const report = assessHealth(input);
    rows.push({ run_at: runAt, category: t.category, user_id: t.userId, strategy_ref: t.ref, strategy_name: t.name, status: report.status, numbers: input as never, reasons: report.reasons as never });
  }
  if (rows.length > 0) {
    const { error } = await db.from("category_health_reports").insert(rows);
    if (error) throw new Error(error.message);
    const { notify } = await import("@/lib/notify.server");
    for (const r of rows.filter((x) => x.status === "failing")) {
      await notify(r.user_id, {
        event: { kind: "category_failing" },
        title: `Category health: ${strategyDisplayName(r.strategy_name)} is Failing`,
        body: (r.reasons as unknown as string[]).slice(0, 2).join("; "),
        link: "/strategy",
        dedupeKey: `category-failing:${r.strategy_ref}:${runAt}`,
      });
    }
  }
  return { reviewed: rows.length, failing: rows.filter((r) => r.status === "failing").length };
}

/** Runs the agent when the newest report is older than RUN_EVERY_MS. */
export async function runCategoryHealthIfDue(now = Date.now()): Promise<{ ran: boolean; reviewed?: number; failing?: number }> {
  const db = await admin();
  const { data } = await db.from("category_health_reports").select("run_at").order("run_at", { ascending: false }).limit(1);
  const last = data?.[0]?.run_at ? Date.parse(data[0].run_at) : 0;
  if (now - last < RUN_EVERY_MS) return { ran: false };
  return { ran: true, ...(await runCategoryHealth(now)) };
}

export interface HealthRow {
  readonly runAt: string;
  readonly category: string;
  readonly strategyName: string;
  readonly status: HealthStatus;
  readonly numbers: Record<string, number | string | boolean | null>;
  readonly reasons: readonly string[];
  readonly mine: boolean;
}

/** The newest report per strategy; `userId` limits it to one holder, null = every holder (staff only). */
export async function latestHealth(userId: string | null, categories: readonly string[] | null): Promise<{ rows: HealthRow[]; nextRunAt: string | null }> {
  const db = await admin();
  const { data: newest } = await db.from("category_health_reports").select("run_at").order("run_at", { ascending: false }).limit(1);
  const runAt = newest?.[0]?.run_at ?? null;
  if (!runAt) return { rows: [], nextRunAt: null };
  let q = db.from("category_health_reports").select("run_at,category,user_id,strategy_name,status,numbers,reasons").eq("run_at", runAt);
  if (userId) q = q.eq("user_id", userId);
  if (categories) q = q.in("category", [...categories]);
  const { data, error } = await q.limit(2000);
  if (error) throw new Error(error.message);
  return {
    rows: (data ?? []).map((r) => ({
      runAt: r.run_at,
      category: r.category,
      strategyName: r.strategy_name,
      status: r.status as HealthStatus,
      numbers: (r.numbers ?? {}) as Record<string, number | string | boolean | null>,
      reasons: (r.reasons ?? []) as string[],
      mine: userId !== null && r.user_id === userId,
    })),
    nextRunAt: new Date(Date.parse(runAt) + RUN_EVERY_MS).toISOString(),
  };
}
