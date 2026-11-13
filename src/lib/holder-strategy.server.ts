import { deskPlan, holderStrategySchema, type HolderStrategy } from "@/domain/holder-strategy";
import {
  planSavedSetupSwitchOff,
  UNAVAILABLE_SETUP_PROMPT,
  type SavedSetupFacts,
} from "@/domain/trading-types";

/**
 * Arm one saved account setup on paper.
 * Kraken and Robinhood call the existing go_paper function: live stays off,
 * the schedule turns on, and the desk's paper engine is the only execution
 * path. User Wallet is marked armed and disarms every other strategy, and it
 * does not point the spot scheduler at the wallet. Nothing here submits a
 * live route or places an order.
 */

interface ArmDb {
  from(table: string): {
    select(columns: string): ArmQuery;
    insert(values: Record<string, unknown>): ArmQuery;
    update(values: Record<string, unknown>): ArmQuery;
    delete(): ArmQuery;
  };
  rpc(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ data: unknown; error: { message: string } | null }>;
}

interface ArmQuery {
  eq(column: string, value: unknown): ArmQuery;
  select(columns: string): ArmQuery;
  maybeSingle(): Promise<{
    data: { id: string; source?: string; config: unknown } | null;
    error: { message: string } | null;
  }>;
  single(): Promise<{ data: { id: string } | null; error: { message: string } | null }>;
  then<T>(
    resolve: (value: {
      data: { id: string; config: unknown }[] | null;
      error: { message: string } | null;
    }) => T,
  ): Promise<T>;
}

export type ArmResult =
  | {
      ok: true;
      detail: string;
      wired: "paper_scheduler" | "wallet_manual";
      strategyId: string | null;
    }
  | { ok: false; detail: string };

export async function applySwitchOffPlans<T extends { id: string; config: unknown }>(
  userId: string,
  rows: readonly T[],
  facts: SavedSetupFacts,
  db: ArmDb,
): Promise<(T & { needsType: boolean })[]> {
  const planned = rows.map((row) => ({ row, plan: planSavedSetupSwitchOff(row.config, facts) }));
  const next: (T & { needsType: boolean })[] = [];
  for (const item of planned) {
    if (item.plan.write) {
      const updated = await db
        .from("holder_strategy_setups")
        .update({ config: item.plan.config })
        .eq("id", item.row.id)
        .eq("user_id", userId);
      if (updated.error) {
        next.push({ ...item.row, config: item.plan.config, needsType: true });
        continue;
      }
    }
    next.push({ ...item.row, config: item.plan.config, needsType: item.plan.needsType });
  }
  if (planned.some((item) => item.plan.disarmAccountStrategies)) {
    await db
      .from("strategies")
      .update({ armed: false })
      .eq("user_id", userId)
      .eq("source", "account")
      .eq("armed", true);
  }
  return next;
}

export async function armSavedSetup(
  userId: string,
  setupId: string,
  db?: ArmDb,
  facts?: SavedSetupFacts,
): Promise<ArmResult> {
  const { holderEntryProblem } = await import("@/lib/holder-policy.server");
  const eligibility = await holderEntryProblem(userId, "paper");
  if (eligibility) return { ok: false, detail: eligibility };
  const database =
    db ??
    ((await import("@/integrations/supabase/client.server")).supabaseAdmin as unknown as ArmDb);
  const { data: row, error } = await database
    .from("holder_strategy_setups")
    .select("id,source,config")
    .eq("id", setupId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !row) return { ok: false, detail: "That setup is not on your account." };
  if (facts && planSavedSetupSwitchOff(row.config, facts).needsType) {
    await applySwitchOffPlans(userId, [row], facts, database);
    return { ok: false, detail: UNAVAILABLE_SETUP_PROMPT };
  }
  const parsed = holderStrategySchema.safeParse(row.config);
  if (!parsed.success)
    return {
      ok: false,
      detail: "This saved setup cannot be armed. Save it again with strategy and risk limits.",
    };
  const plan = deskPlan(parsed.data);
  if (!plan.ok) return { ok: false, detail: plan.reason };
  if (plan.wire === "wallet_manual") {
    const off = await database.from("profiles").update({ live_enabled: false }).eq("id", userId);
    if (off.error)
      return { ok: false, detail: "Live trading could not be kept off. Nothing was placed." };
    const disarmed = await database
      .from("strategies")
      .update({ armed: false })
      .eq("user_id", userId)
      .eq("armed", true);
    if (disarmed.error)
      return { ok: false, detail: "Other strategies could not be disarmed. Nothing was placed." };
    const marked = await markAccountArmed(database, userId, setupId);
    return {
      ok: true,
      wired: "wallet_manual",
      strategyId: null,
      detail: marked
        ? "Armed. User Wallet stays fully manual. No order was placed and the spot scheduler was not pointed at this path."
        : "Armed. User Wallet stays fully manual. No order was placed. The account list could not be marked.",
    };
  }
  const created = await database
    .from("strategies")
    .insert({
      user_id: userId,
      name: plan.row.name,
      source: plan.row.source,
      kind: plan.row.kind,
      raw_text: plan.row.raw_text,
      params: plan.row.params,
      armed: false,
      // Row mode is the scheduler's lookup key. go_paper keeps live_enabled false, so the desk runs the paper engine.
      mode: "live",
    })
    .select("id")
    .single();
  if (created.error || !created.data?.id)
    return { ok: false, detail: "The paper strategy could not be saved. Nothing was armed." };
  const paper = await database.rpc("go_paper", {
    _user_id: userId,
    _strategy_id: created.data.id,
    _venue: plan.venue,
    _audit: { accepted: true, via: "strategy-builder" },
  });
  if (paper.error || paper.data !== true) {
    if (paper.error) console.error("[strategy-builder] paper arm failed:", paper.error.message);
    await database
      .from("strategies")
      .delete()
      .eq("id", created.data.id)
      .eq("user_id", userId)
      .eq("armed", false);
    return { ok: false, detail: "Could not arm on paper. Nothing was placed." };
  }
  const marked = await markAccountArmed(database, userId, setupId);
  const venue = plan.venue === "kraken" ? "Kraken" : "Robinhood";
  return {
    ok: true,
    wired: "paper_scheduler",
    strategyId: created.data.id,
    detail: marked
      ? `Armed on paper. This is the one armed strategy. ${venue} uses the saved limits, and the scheduler will run it through the paper engine. No real order was placed.`
      : `Armed on paper through the scheduler and the paper engine. No real order was placed. The account list could not be marked.`,
  };
}

async function markAccountArmed(db: ArmDb, userId: string, setupId: string): Promise<boolean> {
  const listed = await db.from("holder_strategy_setups").select("id,config").eq("user_id", userId);
  if (listed.error || !listed.data) return false;
  for (const row of listed.data) {
    const config =
      row.config && typeof row.config === "object"
        ? { ...(row.config as HolderStrategy), armed: row.id === setupId }
        : { armed: row.id === setupId };
    const updated = await db
      .from("holder_strategy_setups")
      .update({ config })
      .eq("id", row.id)
      .eq("user_id", userId);
    if (updated.error) return false;
  }
  return true;
}
