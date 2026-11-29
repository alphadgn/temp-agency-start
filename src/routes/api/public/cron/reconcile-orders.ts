import { createFileRoute } from "@tanstack/react-router";

/**
 * Per-minute schedule: reads every open live Kraken and Robinhood order and
 * records any fill the venue reports, so fills appear without anyone pressing
 * a button. Public by placement; the shared secret is checked first.
 */
export const Route = createFileRoute("/api/public/cron/reconcile-orders")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const given = request.headers.get("x-cron-secret");
        if (!given) return new Response("Unauthorized", { status: 401 });
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { timingSafeEqual } = await import("node:crypto");
        const same = (a: string, b: string) => {
          const x = Buffer.from(a);
          const y = Buffer.from(b);
          return x.length === y.length && timingSafeEqual(x, y);
        };
        const platform = process.env["LOVABLE_CRON_SECRET"] ?? null;
        let allowed = platform !== null && same(given, platform);
        if (!allowed) {
          const { data: cfg } = await supabaseAdmin.from("service_config").select("value").eq("key", "cron_token").maybeSingle();
          allowed = cfg?.value !== undefined && same(given, cfg.value);
        }
        if (!allowed) return new Response("Unauthorized", { status: 401 });

        // Price store first, so the exits below decide on fresh closed candles.
        // Public data only; a failure here never stops reconciliation.
        let candleNote = "candles: skipped";
        try {
          const { syncCandles, extendCandlesFromTrades, pruneCandles } = await import("@/lib/candles.server");
          const now = Date.now();
          const synced = await syncCandles(now);
          const extended = await extendCandlesFromTrades(2);
          if (Math.floor(now / 60_000) % 60 === 7) await pruneCandles(now);
          candleNote = `candles: ${synced.written} synced, ${extended.candles} built from trades${synced.failed.length > 0 ? `, failed ${synced.failed.join("; ")}` : ""}`;
          // Backtest history (Coinbase hourly since Oct 2024, own keys, never read by live indicators).
          const { extendBacktestHistory } = await import("@/lib/backtests.server");
          const bt = await extendBacktestHistory(2, now);
          candleNote += `, backtest history +${bt.written}${bt.done ? "" : " (still filling)"}`;
        } catch (e) {
          candleNote = `candles: failed (${e instanceof Error ? e.message.slice(0, 120) : "error"})`;
        }

        // The Hedge Point's data: 1-minute trade-flow bars (Kraken public Trades,
        // aggressor side) and point-in-time estimated dealer gamma (Deribit, BTC/ETH).
        let flowNote = "flow: skipped";
        try {
          const { syncFlowBars } = await import("@/lib/order-flow.server");
          const { snapshotAllDealerGamma } = await import("@/lib/dealer-gamma.server");
          const [flow, gamma] = await Promise.all([syncFlowBars(Date.now(), 4), snapshotAllDealerGamma(Date.now())]);
          flowNote = `flow: ${flow.bars} bars from ${flow.pages} pages${flow.notes.length ? ` (${flow.notes.join("; ").slice(0, 120)})` : ""}; gamma: ${gamma.join("; ")}`;
        } catch (e) {
          flowNote = `flow: failed (${e instanceof Error ? e.message.slice(0, 120) : "error"})`;
        }
        candleNote += `; ${flowNote}`;
        // Settled Kalshi crypto-threshold markets for the Event Edge backtest (public data).
        try {
          const { syncSettledKalshi } = await import("@/lib/kalshi-event-edge.server");
          const k = await syncSettledKalshi(Date.now(), 30);
          candleNote += `; kalshi settled +${k.stored}${k.notes.length ? ` (${k.notes.join("; ").slice(0, 80)})` : ""}`;
        } catch (e) {
          candleNote += `; kalshi settled: failed (${e instanceof Error ? e.message.slice(0, 80) : "error"})`;
        }
        // Hedge Point backtest months over the stored history, a couple at a time.
        if (Math.floor(Date.now() / 60_000) % 5 === 2) {
          try {
            const { advanceHedgeBacktests } = await import("@/lib/hedge-point-backtest.server");
            candleNote += `; hedge backtest months ready ${await advanceHedgeBacktests(Date.now())}`;
          } catch (e) {
            candleNote += `; hedge backtest: failed (${e instanceof Error ? e.message.slice(0, 80) : "error"})`;
          }
        }

        const { data: open } = await supabaseAdmin
          .from("proposals")
          .select("user_id")
          .eq("mode", "live")
          .in("venue", ["kraken", "robinhood"])
          .in("state", ["placed", "resting"])
          .limit(5000);
        const { holdersWithPositions, managePositionsFor } = await import("@/lib/positions.server");
        const positionHolders = await holdersWithPositions();
        const users = [...new Set([...(open ?? []).map((r) => r.user_id), ...positionHolders])];
        const { reconcileVenueOrdersFor } = await import("@/lib/reconcile-venues.server");
        let checked = 0;
        let filled = 0;
        let failed = 0;
        let exits = 0;
        for (const u of users) {
          try {
            const r = await reconcileVenueOrdersFor(u);
            checked += r.checked;
            filled += r.filled;
          } catch {
            failed += 1;
          }
          // Exits run whatever the trading state: the kill switch blocks entries only.
          try {
            const m = await managePositionsFor(u);
            exits += m.exits;
          } catch {
            failed += 1;
          }
        }
        // The Hedge Point evaluates entries once per completed 1-minute bar. Each
        // tick is the full desk run (every gate: live opt-in, kill switch,
        // trading state, roster, posting, role) limited to the Hedge Point pass.
        let hedgeTicks = 0;
        try {
          const { data: hedge } = await supabaseAdmin.from("strategies").select("user_id").eq("armed", true).limit(1000);
          const hedgeUsers = [...new Set((hedge ?? []).map((r) => r.user_id))];
          if (hedgeUsers.length > 0) {
            const { data: auto } = await supabaseAdmin.from("automation_settings").select("user_id,venue").eq("enabled", true).in("user_id", hedgeUsers);
            const url = new URL(request.url);
            const { runScheduledAgents } = await import("@/lib/agent-schedule.server");
            for (const row of auto ?? []) {
              try {
                await runScheduledAgents({ supabase: supabaseAdmin, userId: row.user_id, mode: "live", now: Date.now(), origin: `${url.protocol}//${url.host}`, venue: row.venue === "kraken" || row.venue === "robinhood" || row.venue === "polymarket" ? row.venue : "both" });
                hedgeTicks += 1;
              } catch {
                failed += 1;
              }
            }
          }
        } catch {
          failed += 1;
        }
        candleNote += `; hedge ticks ${hedgeTicks}`;
        // Paper tournament: shares this minute schedule (no second job). Paper
        // only, after every live step, and it can never fail this run.
        let tournament = "not run";
        try {
          const { tickAllTournaments } = await import("@/lib/paper-tournament.server");
          const t = await tickAllTournaments(supabaseAdmin, Date.now());
          tournament = `${t.accounts} paper accounts`;
        } catch (e) {
          tournament = `paper tournament failed: ${e instanceof Error ? e.message : "error"}`;
        }
        candleNote += `; ${tournament}`;

        // Relay recovery rides this existing one-minute run after every trading
        // step. One lease and one request per pass prevent overlap and bound work;
        // no additional frequent schedule is created.
        let relayNote = "not run";
        try {
          const url = new URL(request.url);
          const { defaultChiefOfStaffPollDeps, pollChiefOfStaffRelay } = await import("@/lib/chief-of-staff-relay-poll.server");
          const relay = await pollChiefOfStaffRelay(
            { thread: "main", origin: `${url.protocol}//${url.host}` },
            { ...defaultChiefOfStaffPollDeps, maxPerRun: 1 },
          );
          relayNote = `read ${relay.read}, unanswered ${relay.unanswered}, replied ${relay.replied}, failed ${relay.failed}`;
          if (relay.unanswered || relay.replied || relay.failed || relay.skippedReason) {
            const { logSystemEvent } = await import("@/lib/admin.server");
            await logSystemEvent("cron:chief-of-staff-relay", relay.failed === 0 && !relay.skippedReason, `fallback: ${relayNote}`);
          }
        } catch (e) {
          relayNote = `failed: ${e instanceof Error ? e.message.slice(0, 120) : "error"}`;
          console.error("[chief-of-staff-relay-fallback]", relayNote);
        }
        {
          const { logSystemEvent } = await import("@/lib/admin.server");
          await logSystemEvent("cron:reconcile-orders", failed === 0, `${users.length} holders, ${checked} checked, ${filled} filled, ${exits} exits, ${failed} failed; ${candleNote}`.slice(0, 500));
        }
        return Response.json({ holders: users.length, checked, filled, exits, failed, candles: candleNote, relay: relayNote });
      },
    },
  },
});
