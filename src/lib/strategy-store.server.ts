import { z } from "zod";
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
});

export type UserStrategyInput = z.input<typeof userStrategyInput>;

export async function insertUserStrategy(userId: string, input: UserStrategyInput): Promise<{ id: string; rules: StrategyRule[] }> {
  const data = userStrategyInput.parse(input);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: row, error } = await supabaseAdmin
    .from("strategies")
    .insert({
      user_id: userId,
      name: data.name,
      source: data.source,
      raw_csv: data.rawCsv,
      raw_text: data.rawText,
      params: { rules: data.rules } as never,
      armed: false,
      mode: "live",
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return { id: row.id, rules: data.rules };
}
