import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
import type { GoLiveReadiness } from "@/domain/go-live";

/**
 * The one place that turns live trading on, off, or to paper. Every switch
 * (live funds, Automatic, agreements, trading state, schedule, venue, the
 * TEMP's posting, arming) moves inside one database transaction.
 */

const input = z.object({ strategyId: z.string().uuid(), venue: z.enum(["kraken", "robinhood"]) });

export const goLiveReadiness = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => input.parse(d))
  .handler(async ({ data, context }): Promise<GoLiveReadiness> => {
    const { readGoLive } = await import("@/lib/go-live.server");
    const readiness = await readGoLive(context.userId, data.strategyId, data.venue);
    const { requireBalanceConfirmation } = await import("@/lib/balance-gate.server");
    const problem = await requireBalanceConfirmation(context.userId, data.venue);
    return problem ? { ...readiness, blockers: [...readiness.blockers, problem] } : readiness;
  });

export const goLive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => input.extend({ accepted: z.literal(true) }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; blockers: readonly string[]; detail: string }> => {
    const { LIVE_ROUTE_ACTIVE } = await import("@/domain/live-route");
    if (!LIVE_ROUTE_ACTIVE) return { ok: false, blockers: ["Live trading is inactive in this preview."], detail: "Nothing was changed." };
    const { readGoLive } = await import("@/lib/go-live.server");
    // Re-read on the server: the dialog's copy is never trusted.
    const { requireBalanceConfirmation } = await import("@/lib/balance-gate.server");
    const confirmationProblem = await requireBalanceConfirmation(context.userId, data.venue);
    if (confirmationProblem) return { ok: false, blockers: [confirmationProblem], detail: "Nothing was changed." };
    const ready = await readGoLive(context.userId, data.strategyId, data.venue);
    if (ready.blockers.length > 0) {
      return { ok: false, blockers: ready.blockers, detail: "Nothing was changed." };
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: ok, error } = await supabaseAdmin.rpc("go_live", {
      _user_id: context.userId,
      _strategy_id: data.strategyId,
      _venue: data.venue,
      _auto_exit: ready.hasExits,
      _audit: { accepted: true, acknowledgments: ready.acknowledgments, caps: ready.caps, strategyName: ready.strategyName } as never,
    });
    if (error) {
      console.error("[go-live] transaction failed:", error.message);
      return { ok: false, blockers: ["The change could not be saved. Nothing was changed."], detail: "Nothing was changed." };
    }
    if (!ok) return { ok: false, blockers: ["That strategy is not yours, or no TEMP is posted."], detail: "Nothing was changed." };
    return { ok: true, blockers: [], detail: `${ready.strategyName} is live on ${data.venue === "kraken" ? "Kraken" : "Robinhood"}: armed, Automatic on, Running, schedule on.` };
  });

export const goPaper = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => input.parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; detail: string }> => {
    const { holderEntryProblem } = await import("@/lib/holder-policy.server");
    const eligibility = await holderEntryProblem(context.userId, "paper");
    if (eligibility) return { ok: false, detail: eligibility };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: ok, error } = await supabaseAdmin.rpc("go_paper", {
      _user_id: context.userId,
      _strategy_id: data.strategyId,
      _venue: data.venue,
      _audit: { accepted: true } as never,
    });
    if (error || !ok) return { ok: false, detail: "Could not switch to paper. Nothing was changed." };
    return { ok: true, detail: "Paper: this strategy is armed and trades simulated money at the real quote. No real account is touched." };
  });

export const stopLive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; detail: string }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.rpc("stop_live", { _user_id: context.userId, _audit: { accepted: true } as never });
    if (error) return { ok: false, detail: "Could not stop live trading. Nothing was changed." };
    return { ok: true, detail: "Live stopped: no new buys. Open positions keep their protective stop, trim and take-profit sells." };
  });
