import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * The Risk management container: the holder's armed strategy settings plus
 * today's market facts (account equity read live from Kraken, the holder's
 * Kraken fee tier, today's price, ATR(14) on the signal timeframe and Kraken's
 * minimum order per coin). The page computes the risk with the pure
 * `riskReport`; a save goes through `saveReentryVersioned` (schema, daily cap,
 * take-profit vs fees, mandatory stops) after the Kraken minimums are re-read.
 */

const num = (v: unknown): number | null => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

async function marketFacts(userId: string, assets: readonly string[], intervalMinutes: number) {
  const { krakenMinimumsFor } = await import("@/lib/kraken-minimums.server");
  const { assetPairs, ticker, ohlcCandles } = await import("@/lib/kraken.server");
  const { pairForAsset } = await import("@/lib/kraken-board.server");
  const { indicators } = await import("@/domain/entry-features");
  const mins = await krakenMinimumsFor(userId, assets);
  const specs = await assetPairs().catch(() => null);
  const out: { asset: string; priceUsd: number | null; atrUsd: number | null; minOrderUsd: number | null; pair: string }[] = [];
  for (const m of mins) {
    let priceUsd: number | null = null;
    let atrUsd: number | null = null;
    const spec = specs?.get(m.pair) ?? specs?.get(pairForAsset(m.asset === "BTC" ? "XBT" : m.asset, "USDC")) ?? null;
    if (spec) {
      const top = await ticker(spec).catch(() => null);
      priceUsd = top?.ask ?? null;
      try {
        const now = Date.now();
        const closed = (await ohlcCandles(spec, intervalMinutes)).filter((c) => c.t + intervalMinutes * 60_000 <= now);
        if (closed.length >= 16) {
          const ind = indicators(closed, intervalMinutes * 60_000);
          const a = ind.atr[closed.length - 1];
          atrUsd = a !== undefined && Number.isFinite(a) ? a : null;
        }
      } catch {
        atrUsd = null;
      }
    }
    out.push({ asset: m.asset, priceUsd, atrUsd, minOrderUsd: m.minOrderUsd, pair: m.pair });
  }
  return out;
}

export const readRiskManagement = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { strategyRuleSchema, spotIndicatorsOf, slippageBps } = await import("@/domain/strategy");
    const { data: armed } = await db.from("strategies").select("id,name,kind,params,mode").eq("user_id", context.userId).eq("armed", true).maybeSingle();
    if (!armed) return { strategy: null } as const;
    const raw = ((armed.params as { rules?: unknown[] } | null)?.rules ?? []) as unknown[];
    const rules = raw.map((r) => strategyRuleSchema.safeParse(r)).filter((p) => p.success).map((p) => p.data!);
    const editable = armed.kind === "reentry" && rules.length > 0 && (armed.params as { category?: string } | null)?.category !== "prediction";
    const first = rules[0] ?? null;
    const sameEverywhere = rules.every((r) => ["max_stake_usd", "stop_loss_pct", "trailing_stop_pct", "take_profit_pct", "daily_cap_usd", "max_open_positions", "min_account_balance_usd", "trail_mode", "trail_atr_mult"].every((k) => JSON.stringify((r as Record<string, unknown>)[k] ?? null) === JSON.stringify((first as Record<string, unknown> | null)?.[k] ?? null)));
    const intervalMinutes = first ? spotIndicatorsOf(first).intervalMinutes : 60;
    const assets = [...new Set(rules.map((r) => r.asset))];

    // Equity and fees, read live; unknown stays unknown.
    let equityUsd: number | null = null;
    let equityNote: string | null = null;
    const { loadKraken } = await import("@/lib/kraken-credentials.server");
    const stored = await loadKraken(context.userId).catch(() => null);
    if (!stored?.key) equityNote = "Kraken is not connected, so the account balance is unknown.";
    else {
      try {
        const { readKrakenBook } = await import("@/lib/kraken-book.server");
        const book = await readKrakenBook(stored.key);
        if (book.ok) equityUsd = book.totalUsd;
        else equityNote = "Kraken's balance could not be read just now.";
      } catch {
        equityNote = "Kraken's balance could not be read just now.";
      }
    }
    const { krakenFeeTier } = await import("@/lib/fee-tier.server");
    const { takerRateFor, makerRateFor } = await import("@/domain/fee-tier");
    const { DEFAULT_TAKER_RATE } = await import("@/domain/fees");
    const tier = await krakenFeeTier(context.userId, { key: stored?.key ?? null }).catch(() => null);
    const taker = takerRateFor(tier, null);
    const maker = makerRateFor(tier, null);
    let openWorstUsd: number | null = null;
    try {
      const { openWorstCaseUsd } = await import("@/lib/risk-budget.server");
      openWorstUsd = await openWorstCaseUsd(context.userId, "kraken", "live", taker ?? DEFAULT_TAKER_RATE);
    } catch {
      openWorstUsd = null;
    }
    const market = assets.length > 0 ? await marketFacts(context.userId, assets, intervalMinutes) : [];

    return {
      strategy: {
        id: armed.id,
        name: armed.name,
        kind: armed.kind,
        paperOnly: Boolean((armed.params as { paper_only?: unknown } | null)?.paper_only),
        editable,
        sameEverywhere,
        intervalMinutes,
        values: first
          ? {
              max_stake_usd: first.max_stake_usd,
              stop_loss_pct: first.stop_loss_pct ?? null,
              trailing_stop_pct: first.trailing_stop_pct ?? null,
              trail_mode: (first.trail_mode ?? "pct") as "pct" | "atr",
              trail_atr_mult: first.trail_atr_mult ?? null,
              trail_start_after_r: first.trail_start_after_r === true,
              take_profit_pct: first.take_profit_pct ?? null,
              daily_cap_usd: first.daily_cap_usd,
              max_open_positions: first.max_open_positions ?? null,
              min_account_balance_usd: first.min_account_balance_usd ?? null,
              slippage_bps: slippageBps(first),
              entry_maker: first.entry_order_type === "limit_post_only",
            }
          : null,
      },
      facts: {
        equityUsd,
        equityNote,
        takerRate: taker ?? DEFAULT_TAKER_RATE,
        makerRate: maker,
        feeSource: (taker === null ? "published_estimate" : "kraken_tier") as "kraken_tier" | "published_estimate",
        openWorstUsd,
        assets: market.map(({ asset, priceUsd, atrUsd, minOrderUsd }) => ({ asset, priceUsd: num(priceUsd), atrUsd: num(atrUsd), minOrderUsd: num(minOrderUsd) })),
        readAt: new Date().toISOString(),
      },
    } as const;
  });

const saveInput = z.object({
  strategyId: z.string().uuid(),
  values: z.object({
    max_stake_usd: z.number().finite().positive().max(10_000),
    stop_loss_pct: z.number().finite().positive().max(50).nullable(),
    trailing_stop_pct: z.number().finite().positive().max(50).nullable(),
    trail_atr_mult: z.number().finite().positive().max(20).nullable(),
    take_profit_pct: z.number().finite().positive().max(1000).nullable(),
    daily_cap_usd: z.number().finite().positive().max(100_000),
    max_open_positions: z.number().int().min(1).max(1000).nullable(),
    min_account_balance_usd: z.number().finite().min(0).max(10_000_000).nullable(),
  }),
});

export const saveRiskManagement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => saveInput.parse(d))
  .handler(async ({ context, data }) => {
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { data: row } = await db.from("strategies").select("id,kind,params").eq("id", data.strategyId).eq("user_id", context.userId).maybeSingle();
    if (!row) return { ok: false as const, reason: "That strategy is not yours or no longer exists." };
    if (row.kind !== "reentry") return { ok: false as const, reason: "This strategy's settings are edited on its own Strategy page." };
    const rules = ((row.params as { rules?: { asset: string; trail_mode?: string | null }[] } | null)?.rules ?? []);
    const { stopRuleProblem } = await import("@/domain/risk-management");
    const atr = rules[0]?.trail_mode === "atr";
    const stop = stopRuleProblem({ stopLossPct: data.values.stop_loss_pct, trailingStopPct: data.values.trailing_stop_pct, trailMode: atr ? "atr" : "pct", trailAtrMult: data.values.trail_atr_mult });
    if (stop) return { ok: false as const, reason: `Not saved: ${stop}` };
    // Venue minimums, re-read now: a stake Kraken would refuse is never saved; an unread minimum blocks too.
    const { krakenMinimumsFor } = await import("@/lib/kraken-minimums.server");
    const mins = await krakenMinimumsFor(context.userId, [...new Set(rules.map((r) => r.asset))]);
    const short = mins.filter((m) => m.minOrderUsd === null || data.values.max_stake_usd < m.minOrderUsd);
    if (short.length > 0) {
      return { ok: false as const, reason: `Not saved: Kraken's minimum blocks the $${data.values.max_stake_usd} stake: ${short.map((m) => `${m.asset} ${m.minOrderUsd === null ? "could not be read" : `needs $${m.minOrderUsd.toFixed(2)}`}`).join(", ")}.` };
    }
    const values: Record<string, unknown> = {
      max_stake_usd: data.values.max_stake_usd,
      stop_loss_pct: data.values.stop_loss_pct,
      take_profit_pct: data.values.take_profit_pct,
      daily_cap_usd: data.values.daily_cap_usd,
      max_open_positions: data.values.max_open_positions,
      min_account_balance_usd: data.values.min_account_balance_usd,
    };
    if (atr) values["trail_atr_mult"] = data.values.trail_atr_mult;
    else values["trailing_stop_pct"] = data.values.trailing_stop_pct;
    const { saveReentryVersioned } = await import("@/lib/strategy-store.server");
    const saved = await saveReentryVersioned(context.userId, row.id, values, "holder changed risk settings in Risk management");
    if (!saved.ok) return { ok: false as const, reason: saved.reason.startsWith("Not saved") ? saved.reason : `Not saved: ${saved.reason}` };
    return { ok: true as const, changed: saved.changed, version: saved.version };
  });
