import { z } from "zod";
import { withDefaultAnalysisFilters } from "@/domain/analysis-filters";
import { strategyRuleSchema, type StrategyRule } from "@/domain/strategy";

/**
 * The one insert for a holder's own strategy (upload, spreadsheet or plain
 * English). `saveStrategy` calls it after the browser's confirm step; every
 * rule is re-validated here against the same schema, so nothing the browser
 * sends is trusted. Saved strategies are never armed: they are inert until
 * Go live or Go paper.
 */
export const userStrategyInput = z.object({
  name: z.string().min(1).max(120),
  source: z.enum(["csv", "csv+ai", "xlsx", "xlsx+ai", "text+ai"]),
  rawCsv: z.string().max(200_000),
  rawText: z.string().max(20_000).nullable().default(null),
  rules: z.array(strategyRuleSchema).min(1),
  /** Strategy menu category; its rule set decides the checks (see category-rules.ts). */
  category: z.enum(["crypto", "metals", "energy", "indices", "prediction"]).default("crypto"),
});

export type UserStrategyInput = z.input<typeof userStrategyInput>;

export async function insertUserStrategy(userId: string, input: UserStrategyInput): Promise<{ id: string; rules: StrategyRule[] }> {
  const data = userStrategyInput.parse(input);
  const { categoryRulesProblem, categoryForGroup } = await import("@/domain/category-rules");
  const noStop = categoryRulesProblem(categoryForGroup(data.category), data.rules);
  if (noStop) throw new Error(noStop);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: row, error } = await supabaseAdmin
    .from("strategies")
    .insert({
      user_id: userId,
      name: data.name,
      source: data.source,
      raw_csv: data.rawCsv,
      raw_text: data.rawText,
      params: withDefaultAnalysisFilters({ rules: data.rules, category: data.category }) as never,
      armed: false,
      mode: "live",
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return { id: row.id, rules: data.rules };
}

/**
 * The one save for a Re-entry / User data strategy's settings. Every rule is
 * re-validated against the rule schema, the stake must fit the daily cap and
 * the take-profit must clear fees and slippage. A successful save appends one
 * `strategy_updated` event listing every changed field, so each change is on
 * the record with its reason.
 */
export async function saveReentryValues(
  userId: string,
  id: string,
  values: Record<string, unknown>,
  detail = "holder changed strategy settings",
): Promise<{ ok: true; changed: string[] } | { ok: false; reason: string }> {
  const { reentryPatch, REENTRY_PARAMS } = await import("@/domain/strategy-params");
  const { takeProfitShortfall } = await import("@/domain/fees");
  const { slippageBps } = await import("@/domain/strategy");
  const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  const { data: row, error } = await db.from("strategies").select("params,kind,name").eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) return { ok: false, reason: "That strategy is not yours or no longer exists." };
  if (row.kind !== "reentry") return { ok: false, reason: "This strategy has its own settings." };
  const rules = readRules(row.params);
  if (rules.length === 0) return { ok: false, reason: "This strategy has no rules to change." };
  const patch = reentryPatch(values);
  const label = (key: string) => REENTRY_PARAMS.find((p) => p.key === key)?.label ?? key;
  const next: StrategyRule[] = [];
  for (const r of rules) {
    const parsed = strategyRuleSchema.safeParse({ ...r, ...patch });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const key = String(issue?.path[0] ?? (issue?.message.split(":")[0] ?? "rule"));
      return { ok: false, reason: `${label(key)}: ${issue?.message.replace(/^[a-z_]+: /, "") ?? "not valid"}` };
    }
    const rule = parsed.data;
    if (rule.max_stake_usd > rule.daily_cap_usd) return { ok: false, reason: `$${rule.max_stake_usd} a trade is more than the $${rule.daily_cap_usd} daily cap.` };
    const tp = takeProfitShortfall(rule.take_profit_pct, slippageBps(rule));
    if (tp) return { ok: false, reason: `Not saved: the ${tp}. Raise the take-profit or lower the slippage tolerance.` };
    next.push(rule);
  }
  {
    const { categoryRulesProblem, categoryOfStrategy } = await import("@/domain/category-rules");
    const problem = categoryRulesProblem(categoryOfStrategy(row.kind, row.params), next);
    if (problem) return { ok: false, reason: problem };
  }
  const changes: Record<string, { from: (number | string | null)[]; to: (number | string | null)[] }> = {};
  const keys = new Set([...rules.flatMap((r) => Object.keys(r)), ...next.flatMap((r) => Object.keys(r))]);
  for (const k of keys) {
    const from = rules.map((r) => scalar((r as Record<string, unknown>)[k]));
    const to = next.map((r) => scalar((r as Record<string, unknown>)[k]));
    if (JSON.stringify(from) !== JSON.stringify(to)) changes[k] = { from, to };
  }
  const params = (row.params ?? {}) as Record<string, unknown>;
  const { error: upd } = await db.from("strategies").update({ params: { ...params, rules: next } as never }).eq("id", id).eq("user_id", userId);
  if (upd) throw new Error(upd.message);
  const changed = Object.keys(changes);
  if (changed.length > 0) await appendStrategyUpdated(userId, id, row.name, changes, detail);
  return { ok: true, changed };
}

/** The newest two versions of a strategy (append-only `strategy_versions`). */
export async function latestStrategyVersions(strategyId: string): Promise<{ next: number; latest: { version: number; params: unknown } | null; previous: { version: number; params: unknown } | null }> {
  const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  const { data } = await db.from("strategy_versions").select("version,params").eq("strategy_id", strategyId).order("version", { ascending: false }).limit(2);
  const latest = data?.[0] ?? null;
  return { next: (latest?.version ?? 0) + 1, latest, previous: data?.[1] ?? null };
}

/** Append one version row with these params. */
export async function appendStrategyVersion(userId: string, strategyId: string, params: unknown): Promise<number> {
  const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  const { next } = await latestStrategyVersions(strategyId);
  const { error } = await db.from("strategy_versions").insert({ strategy_id: strategyId, version: next, user_id: userId, params: params as never });
  if (error) throw new Error(error.message);
  return next;
}

/**
 * `saveReentryValues` as a reversible version: the settings it replaces are
 * kept as version 1 when the strategy has no history yet, and a successful
 * change appends the new settings as the next version (Revert goes back one).
 * An unchanged save writes no version.
 */
export async function saveReentryVersioned(
  userId: string,
  id: string,
  values: Record<string, unknown>,
  detail: string,
): Promise<{ ok: true; changed: string[]; version: number | null } | { ok: false; reason: string }> {
  const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  const { data: before } = await db.from("strategies").select("params").eq("id", id).eq("user_id", userId).maybeSingle();
  if (!before) return { ok: false, reason: "That strategy is not yours or no longer exists." };
  const { latest } = await latestStrategyVersions(id);
  const saved = await saveReentryValues(userId, id, values, detail);
  if (!saved.ok) return saved;
  if (saved.changed.length === 0) return { ok: true, changed: [], version: null };
  if (!latest) await appendStrategyVersion(userId, id, before.params);
  const { data: after } = await db.from("strategies").select("params").eq("id", id).eq("user_id", userId).single();
  const version = await appendStrategyVersion(userId, id, after?.params);
  return { ok: true, changed: saved.changed, version };
}


/**
 * The one save for a strategy's optional signal filters, on every rule of any
 * kind that has rules. Each rule is re-validated (unknown signals and
 * out-of-range thresholds are refused) and the change is one
 * `strategy_updated` event. An empty object switches every filter off.
 */
export async function saveSignalFilters(
  userId: string,
  id: string,
  filters: Record<string, { op: "gte" | "lte"; value: number }>,
): Promise<{ ok: true; changed: string[] } | { ok: false; reason: string }> {
  const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  const { data: row, error } = await db.from("strategies").select("params,name").eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) return { ok: false, reason: "That strategy is not yours or no longer exists." };
  const rules = readRules(row.params);
  if (rules.length === 0) return { ok: false, reason: "This strategy has no rule checks to filter." };
  const value = Object.keys(filters).length === 0 ? null : filters;
  const next: StrategyRule[] = [];
  for (const r of rules) {
    const parsed = strategyRuleSchema.safeParse({ ...r, signal_filters: value });
    if (!parsed.success) return { ok: false, reason: parsed.error.issues[0]?.message ?? "not valid" };
    next.push(parsed.data);
  }
  const before = JSON.stringify(rules[0]?.signal_filters ?? null);
  const after = JSON.stringify(value);
  if (before === after) return { ok: true, changed: [] };
  const params = (row.params ?? {}) as Record<string, unknown>;
  const { error: upd } = await db.from("strategies").update({ params: { ...params, rules: next } as never }).eq("id", id).eq("user_id", userId);
  if (upd) throw new Error(upd.message);
  await appendStrategyUpdated(userId, id, row.name, { signal_filters: { from: [before], to: [after] } }, "holder changed signal filters");
  return { ok: true, changed: ["signal_filters"] };
}

/**
 * Confluence filters for Think Tank scoring. This does not write signal_filters
 * and does not arm, place, or change an order. An existing strategy needs confirm.
 */
export async function saveAnalysisFilters(
  userId: string,
  id: string,
  next: Record<string, boolean>,
  confirm: boolean,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const { nextAnalysisFilters, readAnalysisFilters } = await import("@/domain/analysis-filters");
  const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  const { data: row, error } = await db.from("strategies").select("params,name").eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) return { ok: false, reason: "That strategy is not yours or no longer exists." };
  const current = readAnalysisFilters(row.params);
  const decided = nextAnalysisFilters({ current, next, confirm });
  if (!decided.ok) return decided;
  const params = (row.params ?? {}) as Record<string, unknown>;
  const { error: upd } = await db
    .from("strategies")
    .update({ params: { ...params, analysis_filters: decided.value } as never })
    .eq("id", id)
    .eq("user_id", userId);
  if (upd) throw new Error(upd.message);
  await appendStrategyUpdated(userId, id, row.name, { analysis_filters: { from: [JSON.stringify(current)], to: [JSON.stringify(decided.value)] } }, "holder confirmed confluence filters");
  return { ok: true };
}

function readRules(params: unknown): StrategyRule[] {
  const rows = (params as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(rows)) return [];
  const out: StrategyRule[] = [];
  for (const row of rows) {
    const parsed = strategyRuleSchema.safeParse(row);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

function scalar(v: unknown): number | string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" || typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "true" : "false";
  return JSON.stringify(v);
}

/** One `strategy_updated` row on the holder's record, under their lowest hired TEMP (the record is per TEMP). */
export async function appendStrategyUpdated(
  userId: string,
  strategyId: string,
  strategyName: string,
  changes: Record<string, { from: (number | string | null)[]; to: (number | string | null)[] }>,
  detail: string,
): Promise<void> {
  const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  const { data: hired } = await db.from("employment_events").select("temp_id").eq("user_id", userId).eq("type", "hired").order("temp_id").limit(1);
  const tempId = hired?.[0]?.temp_id;
  if (typeof tempId !== "number") return;
  const at = Date.now();
  const summary = Object.entries(changes)
    .map(([k, c]) => `${k} ${[...new Set(c.from.map(String))].join("/")} → ${[...new Set(c.to.map(String))].join("/")}`)
    .join(", ");
  const payload = {
    id: `strategy-updated-${strategyId}-${at}`,
    at,
    tempId,
    type: "strategy_updated" as const,
    strategyId,
    strategyName,
    changes,
    detail: `${detail}: ${summary}`,
  };
  const { error } = await db.from("employment_events").insert({ user_id: userId, temp_id: tempId, at: new Date(at).toISOString(), type: "strategy_updated", payload: payload as never });
  if (error) throw new Error(error.message);
}
