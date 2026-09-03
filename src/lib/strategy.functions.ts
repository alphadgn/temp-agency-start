import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { CANONICAL_HEADERS, strategyRuleSchema, validateRule } from "@/domain/strategy";
import type { RejectedRow, StrategyRule } from "@/domain/strategy";

/**
 * The strategy read/write path. The AI gateway is only ever used to MAP a
 * holder's columns onto the canonical schema; nothing it returns is trusted.
 * Every row it produces is validated with the same zod schema an exact-header
 * upload goes through, and nothing reaches the database without an explicit
 * save by the holder.
 */

export interface AiMapping {
  readonly rules: readonly StrategyRule[];
  readonly rejected: readonly RejectedRow[];
  /** Set when the gateway itself could not be reached or did not answer. */
  readonly error: string | null;
}

const AI_URL = "https://ai.gateway.lovable.dev/v1/chat/completions";

export const mapCsvWithAi = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ csv: z.string().min(1).max(200_000) }).parse(data))
  .handler(async ({ data }): Promise<AiMapping> => {
    const key = process.env["LOVABLE_API_KEY"];
    if (!key) {
      return { rules: [], rejected: [], error: "the AI gateway is not configured on this project" };
    }

    const prompt = [
      "Map this CSV onto a fixed trading-strategy schema.",
      `Columns: ${CANONICAL_HEADERS.join(", ")}.`,
      "asset is BTC|ETH|SOL, direction is above|below|any, outcome is yes|no|auto.",
      "Numbers are plain numbers with no currency symbols. notes is a string, use \"\" when absent.",
      'Return strict JSON only: {"rows":[{...}]}. One object per data row, in file order.',
      "Do not invent rows. If a source row cannot be mapped, omit it.",
      "",
      "CSV:",
      data.csv.slice(0, 40_000),
    ].join("\n");

    let content: string;
    try {
      const res = await fetch(AI_URL, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: "google/gemini-2.5-flash",
          messages: [{ role: "user", content: prompt }],
          response_format: { type: "json_object" },
        }),
      });
      if (!res.ok) {
        return {
          rules: [],
          rejected: [],
          error: `the AI gateway answered ${res.status}`,
        };
      }
      const body = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      content = body.choices?.[0]?.message?.content ?? "";
    } catch (e) {
      return {
        rules: [],
        rejected: [],
        error: e instanceof Error ? e.message : "the AI gateway did not answer",
      };
    }

    let rows: unknown[];
    try {
      const parsed: unknown = JSON.parse(content);
      const maybe = (parsed as { rows?: unknown }).rows;
      rows = Array.isArray(maybe) ? maybe : Array.isArray(parsed) ? parsed : [];
    } catch {
      return { rules: [], rejected: [], error: "the AI gateway did not return readable JSON" };
    }

    const rules: StrategyRule[] = [];
    const rejected: RejectedRow[] = [];
    rows.forEach((row, i) => {
      if (typeof row !== "object" || row === null) {
        rejected.push({ line: i + 1, raw: String(row), reason: "not an object" });
        return;
      }
      const result = validateRule(row as Record<string, unknown>);
      if (result.ok) rules.push(result.rule);
      else rejected.push({ line: i + 1, raw: JSON.stringify(row), reason: result.reason });
    });

    return { rules, rejected, error: null };
  });

export interface StoredStrategy {
  readonly id: string;
  readonly name: string;
  readonly source: string;
  readonly armed: boolean;
  readonly createdAt: string;
  readonly rawCsv: string | null;
  readonly rules: readonly StrategyRule[];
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

export const listStrategies = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<StoredStrategy[]> => {
    const { data, error } = await context.supabase
      .from("strategies")
      .select("id,name,source,armed,created_at,raw_csv,params")
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      source: r.source,
      armed: r.armed,
      createdAt: r.created_at,
      rawCsv: r.raw_csv,
      rules: readRules(r.params),
    }));
  });

export const saveStrategy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        name: z.string().min(1).max(120),
        source: z.enum(["csv", "csv+ai"]),
        rawCsv: z.string().max(200_000),
        rules: z.array(strategyRuleSchema).min(1),
      })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<{ id: string }> => {
    const { data: row, error } = await context.supabase
      .from("strategies")
      .insert({
        user_id: context.userId,
        name: data.name,
        source: data.source,
        raw_csv: data.rawCsv,
        params: { rules: data.rules },
        armed: false,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return { id: row.id };
  });

export const setStrategyArmed = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ id: z.string().uuid(), armed: z.boolean() }).parse(data),
  )
  .handler(async ({ data, context }): Promise<{ armed: boolean }> => {
    // Arming one strategy disarms the others: the board obeys exactly one.
    if (data.armed) {
      const { error: clearError } = await context.supabase
        .from("strategies")
        .update({ armed: false })
        .eq("user_id", context.userId)
        .eq("armed", true);
      if (clearError) throw new Error(clearError.message);
    }
    const { error } = await context.supabase
      .from("strategies")
      .update({ armed: data.armed })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { armed: data.armed };
  });
