import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
import { balanceConfirmationProblem } from "@/domain/balance-confirmation";
const venueInput = z.object({ venue: z.enum(["kraken", "robinhood", "kalshi"]) });
export const readHolderBalance = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth, requireHolderAuth]).inputValidator((d: unknown) => venueInput.parse(d))
  .handler(async ({ context, data }) => {
    const { LIVE_ROUTE_ACTIVE } = await import("@/domain/live-route");
    if (!LIVE_ROUTE_ACTIVE) throw new Error("Real balance reads are disabled in this preview. Live remains inactive.");
    const { holderTempCount } = await import("@/lib/holder-count.server");
    const ownership = await holderTempCount(context.supabase, context.userId);
    if (ownership.unreadable || (ownership.held ?? 0) < 1) throw new Error("A verified wallet holding a TEMP is required to confirm balances.");
    const { holderBalance } = await import("@/lib/holder-balance.server");
    return holderBalance(context.userId, data.venue);
  });
export const confirmHolderBalance = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => venueInput.extend({ totalUsd: z.number().finite(), availableUsd: z.number().finite(), readAtMs: z.number().finite() }).parse(d))
  .handler(async ({ context, data }) => {
    const { LIVE_ROUTE_ACTIVE } = await import("@/domain/live-route");
    if (!LIVE_ROUTE_ACTIVE) throw new Error("Real balance confirmation is disabled in this preview.");
    const { holderTempCount } = await import("@/lib/holder-count.server");
    const owner = await holderTempCount(context.supabase, context.userId);
    if (owner.unreadable || (owner.held ?? 0) < 1) throw new Error("A verified wallet holding a TEMP is required.");
    const { holderBalance } = await import("@/lib/holder-balance.server");
    const b = await holderBalance(context.userId, data.venue);
    const problem = balanceConfirmationProblem(b, Date.now());
    if (problem) throw new Error(problem);
    if (Date.now() - data.readAtMs > 300_000 || data.readAtMs > Date.now() || Math.abs(Number(b.totalUsd) - data.totalUsd) > 0.01 || Math.abs(Number(b.availableUsd) - data.availableUsd) > 0.01) throw new Error("The balance changed. Refresh and review the new values.");
    const { data: wallets, error: walletError } = await context.supabase.from("wallet_links").select("address").eq("user_id", context.userId).order("verified_at", { ascending: false }).limit(1);
    const address = wallets?.[0]?.address;
    if (walletError || !address || b.readAtMs === null) throw new Error("Your verified wallet could not be read.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("holder_balance_confirmations").insert({ user_id: context.userId, venue: data.venue, wallet_address: address, balance: { ...b }, read_at: new Date(b.readAtMs).toISOString() });
    if (error) throw new Error("The balance confirmation could not be saved.");
    return { confirmedAt: new Date().toISOString() };
  });