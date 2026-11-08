import { balanceConfirmationProblem, type BalanceSnapshot } from "@/domain/balance-confirmation";
export async function requireBalanceConfirmation(userId: string, venue: BalanceSnapshot["venue"]): Promise<string | null> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { data: confirmation, error } = await db.from("holder_balance_confirmations").select("wallet_address,confirmed_at").eq("user_id", userId).eq("venue", venue).order("confirmed_at", { ascending: false }).limit(1).maybeSingle();
  if (error || !confirmation || Date.now() - Date.parse(confirmation.confirmed_at) > 300_000) return "Confirm your real venue balance within five minutes before going live.";
  const { data: wallet, error: walletError } = await db.from("wallet_links").select("address").eq("user_id", userId).eq("address", confirmation.wallet_address).maybeSingle();
  if (walletError || !wallet) return "The balance confirmation is no longer linked to your verified wallet.";
  const { holderTempCount } = await import("@/lib/holder-count.server");
  const owner = await holderTempCount(db, userId);
  if (owner.unreadable || (owner.held ?? 0) < 1) return "Current TEMP ownership could not be verified.";
  const { holderBalance } = await import("@/lib/holder-balance.server");
  return balanceConfirmationProblem(await holderBalance(userId, venue), Date.now());
}