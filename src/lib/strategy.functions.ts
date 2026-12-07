import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  CANONICAL_HEADERS,
  OPTIONAL_HEADERS,
  rulesFromRows,
  slippageBps,
  strategyRuleSchema,
  type RawStrategyRow,
} from "@/domain/strategy";
import type { RejectedRow, StrategyMode, StrategyRule } from "@/domain/strategy";
import { pullbackParamsSchema, readPullbackParams, strategyKindOf, PULLBACK_NAME, PULLBACK_THEME } from "@/domain/pullback";
import { readShortParams } from "@/domain/short";
import { readHedgeParams } from "@/domain/hedge-point";

/**
 * The strategy read/write path. Three formats: a CSV, a spreadsheet, and
 * plain English: all end at one validator (`rulesFromRows`) and one
 * confirmation step in the UI. The AI gateway is only ever used to MAP a
 * holder's words or columns onto the canonical schema; nothing it returns is
 * trusted, and nothing reaches the database without an explicit save.
 */

export interface AiMapping {
  readonly rules: readonly StrategyRule[];
  readonly rejected: readonly RejectedRow[];
  /** Set when the gateway itself could not be reached or did not answer. */
  readonly error: string | null;
}

const AI_URL = "https://ai.gateway.lovable.dev/v1/chat/completions";

const SCHEMA_BRIEF = [
  `Columns: ${CANONICAL_HEADERS.join(", ")}.`,
  `Optional columns: ${OPTIONAL_HEADERS.join(", ")}.`,
  "asset is BTC|ETH|SOL, direction is above|below|any, outcome is yes|no|auto.",
  "Exit columns (percent numbers, leave out when not stated): take_profit_pct, stop_loss_pct, trailing_stop_pct; max_hold_hours in hours.",
  "venue is kraken|robinhood|paper; leave it out when not stated.",
  "spot_entry is dip|breakout|both (buy on a drop below the recent average, a rise above it, or either); leave it out when not stated.",
  "rsi_buy_below (RSI level that opens a buy when oversold, 0 = off) and rsi_sell_above (RSI level that sells a position in profit, 100 = off); leave them out when not stated.",
  'Numbers are plain numbers with no currency symbols. notes is a string, use "" when absent.',
  'Return strict JSON only: {"rows":[{...}]}. One object per rule.',
  "Do not invent rules. If something cannot be mapped, omit it.",
].join("\n");

/** One gateway call, shared by the column mapper and the plain-English mapper. */
async function mapWithGateway(prompt: string): Promise<AiMapping> {
  const key = process.env["LOVABLE_API_KEY"];
  if (!key) {
    return { rules: [], rejected: [], error: "the AI gateway is not configured on this project" };
  }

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
    if (res.status === 429) {
      return {
        rules: [],
        rejected: [],
        error: "the AI gateway is rate limited: try again shortly",
      };
    }
    if (res.status === 402) {
      return { rules: [], rejected: [], error: "this workspace has no AI credits left" };
    }
    if (!res.ok) {
      return { rules: [], rejected: [], error: `the AI gateway answered ${res.status}` };
    }
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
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

  const raw: RawStrategyRow[] = rows.map((row, i) =>
    typeof row === "object" && row !== null
      ? { line: i + 1, raw: JSON.stringify(row), record: row as Record<string, unknown> }
      : {
          line: i + 1,
          raw: String(row),
          record: {},
          problem: "the model did not return a row object",
        },
  );
  const { rules, rejected } = rulesFromRows(raw);
  return { rules, rejected, error: null };
}

export const mapCsvWithAi = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ csv: z.string().min(1).max(200_000) }).parse(data))
  .handler(async ({ data }): Promise<AiMapping> =>
    mapWithGateway(
      [
        "Map this CSV onto a fixed trading-strategy schema.",
        SCHEMA_BRIEF,
        "One object per data row, in file order.",
        "",
        "CSV:",
        data.csv.slice(0, 40_000),
      ].join("\n"),
    ),
  );

/**
 * Plain English. The holder writes what they want; the model maps it onto the
 * same schema, and the same confirmation table is shown before anything is
 * saved. Nothing here is more trusted than a pasted file.
 */
export const mapTextWithAi = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ text: z.string().min(1).max(20_000) }).parse(data))
  .handler(async ({ data }): Promise<AiMapping> =>
    mapWithGateway(
      [
        "A trader has described a strategy in plain English. Map it onto a fixed schema.",
        SCHEMA_BRIEF,
        "Produce one object per distinct rule the trader described. Do not fill in caps or floors the trader did not state: omit a rule you cannot complete rather than inventing a number.",
        "",
        "What they wrote:",
        data.text.slice(0, 20_000),
      ].join("\n"),
    ),
  );

/* ----------------------------------------------------------- spreadsheets */

export interface SpreadsheetParse {
  readonly sheet: string | null;
  readonly headers: readonly string[];
  readonly rules: readonly StrategyRule[];
  readonly rejected: readonly RejectedRow[];
  readonly error: string | null;
}

/** 4 MB of base64, which is roughly 3 MB of file. A rules sheet is kilobytes. */
const MAX_UPLOAD_BASE64 = 4_000_000;

const DOC_SHEET = /doc|read\s*me|instruction|guide|help|about|notes?$/i;

/**
 * Spreadsheets are parsed on the server, never in the browser: a strategy
 * file is attacker-shaped input and spreadsheet parsers have a poor CVE
 * record. Every cell is treated as untrusted text and coerced by the same
 * code path a CSV goes through.
 */
export const parseSpreadsheet = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        filename: z.string().min(1).max(300),
        base64: z.string().min(1).max(MAX_UPLOAD_BASE64),
      })
      .parse(data),
  )
  .handler(async ({ data }): Promise<SpreadsheetParse> => {
    const blank = { sheet: null, headers: [], rules: [], rejected: [] };
    if (!/\.xlsx?$/i.test(data.filename)) {
      return { ...blank, error: "that is not a .xlsx or .xls file" };
    }

    const XLSX = await import("xlsx");
    let wb: import("xlsx").WorkBook;
    try {
      const bytes = Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0));
      wb = XLSX.read(bytes, { type: "array", cellDates: true, cellFormula: true, cellNF: false });
    } catch (e) {
      return {
        ...blank,
        error:
          e instanceof Error
            ? `the file could not be read: ${e.message}`
            : "the file could not be read",
      };
    }

    const names = wb.SheetNames ?? [];
    const sheetName =
      names.find((n) => n.trim().toLowerCase() === "rules") ??
      names.find((n) => !DOC_SHEET.test(n)) ??
      names[0];
    if (!sheetName) return { ...blank, error: "the workbook has no worksheet" };
    const sheet = wb.Sheets[sheetName];
    if (!sheet || !sheet["!ref"]) {
      return { ...blank, sheet: sheetName, error: `the sheet "${sheetName}" is empty` };
    }

    const range = XLSX.utils.decode_range(sheet["!ref"]);
    const cellAt = (r: number, c: number) =>
      sheet[XLSX.utils.encode_cell({ r, c })] as
        { v?: unknown; f?: string; w?: string } | undefined;

    const headers: string[] = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = cellAt(range.s.r, c);
      headers.push(
        String(cell?.v ?? "")
          .trim()
          .toLowerCase()
          .replace(/\s+/g, "_"),
      );
    }
    const missing = CANONICAL_HEADERS.filter((h) => !headers.includes(h));

    const rows: RawStrategyRow[] = [];
    for (let r = range.s.r + 1; r <= range.e.r; r++) {
      const record: Record<string, unknown> = {};
      const shown: string[] = [];
      let problem: string | undefined;
      let empty = true;
      for (let c = range.s.c; c <= range.e.c; c++) {
        const header = headers[c - range.s.c] ?? "";
        const cell = cellAt(r, c);
        if (cell && cell.f !== undefined && cell.v === undefined) {
          problem = `the cell in "${header || `column ${c + 1}`}" is a formula that has not been calculated, so its value cannot be read`;
        }
        const value = cell?.v ?? "";
        if (String(value).trim() !== "") empty = false;
        if (header) record[header] = value;
        shown.push(String(value ?? ""));
      }
      if (empty) continue;
      rows.push({ line: r + 1, raw: shown.join(","), record, problem });
    }

    if (missing.length > 0) {
      // Fall back to the model, exactly as a CSV with unfamiliar headers does.
      const csv = [headers.join(","), ...rows.map((row) => row.raw)].join("\n");
      const mapped = await mapWithGateway(
        [
          "Map this spreadsheet, exported as CSV, onto a fixed trading-strategy schema.",
          SCHEMA_BRIEF,
          "One object per data row, in file order.",
          "",
          "CSV:",
          csv.slice(0, 40_000),
        ].join("\n"),
      );
      return {
        sheet: sheetName,
        headers,
        rules: mapped.rules,
        rejected: mapped.rejected,
        error: mapped.error,
      };
    }

    const { rules, rejected } = rulesFromRows(rows);
    return { sheet: sheetName, headers, rules, rejected, error: null };
  });

/* --------------------------------------------------------- saved strategies */

export interface StoredStrategy {
  readonly id: string;
  /** The current display name (`strategyDisplayName`), without "(armed)". */
  readonly name: string;
  /** What pickers and headings show: the name plus "(armed)" on the armed one (`strategyLabel`). */
  readonly label: string;
  /** Kind + settings: two saved rows with the same name and fingerprint are the same strategy. */
  readonly fingerprint: string;
  readonly source: string;
  readonly armed: boolean;
  readonly mode: StrategyMode;
  readonly createdAt: string;
  readonly rawCsv: string | null;
  readonly rawText: string | null;
  readonly rules: readonly StrategyRule[];
  readonly kind: import("@/domain/pullback").StrategyKind;
  readonly pullback: import("@/domain/pullback").PullbackParams | null;
  readonly short: import("@/domain/short").ShortParams | null;
  /** The Hedge Point settings (current version), or null for other kinds or settings that no longer validate. */
  readonly hedge: import("@/domain/hedge-point").HedgeParams | null;
  readonly autoExitAgreedAt: string | null;
  /** A Back 2 the Future paper copy: it can never trade real funds. */
  readonly paperOnly?: boolean;
  /** True once this strategy has a saved confluence set. Armed strategies stay unset until the holder confirms. */
  readonly confluenceAdopted?: boolean;
  readonly confluenceFilterIds?: readonly string[];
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
      .select("id,name,source,armed,mode,created_at,raw_csv,raw_text,params,kind,auto_exit_agreed_at")
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    const { strategyDisplayName, strategyFingerprint, strategyLabel } = await import("@/domain/strategy-names");
    const { readConfluenceChoice, confluenceFiltersFor } = await import("@/domain/confluence-filters");
    return (data ?? []).map((r) => ({
      id: r.id,
      name: strategyDisplayName(r.name),
      label: strategyLabel({ name: r.name, armed: r.armed }),
      fingerprint: strategyFingerprint(r.kind ?? "reentry", r.params),
      source: r.source,
      armed: r.armed,
      mode: "live" as const,
      createdAt: r.created_at,
      rawCsv: r.raw_csv,
      rawText: r.raw_text,
      rules: readRules(r.params),
      kind: strategyKindOf(r.kind),
      pullback: strategyKindOf(r.kind) === "pullback" ? readPullbackParams((r.params as { pullback?: unknown } | null)?.pullback) : null,
      short: strategyKindOf(r.kind) === "short" ? readShortParams((r.params as { short?: unknown } | null)?.short) : null,
      hedge: strategyKindOf(r.kind) === "hedge_point" ? readHedgeParams((r.params as { hedge?: unknown } | null)?.hedge) : null,
      autoExitAgreedAt: r.auto_exit_agreed_at,
      paperOnly: Boolean((r.params as { paper_only?: unknown } | null)?.paper_only),
      confluenceAdopted: readConfluenceChoice(r.params).adopted,
      confluenceFilterIds: confluenceFiltersFor({ armed: r.armed, params: r.params }),
    }));
  });

export const saveStrategy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        name: z.string().min(1).max(120),
        source: z.enum(["csv", "csv+ai", "xlsx", "xlsx+ai", "text+ai"]),
        rawCsv: z.string().max(200_000),
        rawText: z.string().max(20_000).nullable().default(null),
        rules: z.array(strategyRuleSchema).min(1),
        /** The Strategy menu category the builder was on; picks the rule set the rules are checked against. */
        category: z.enum(["crypto", "metals", "energy", "indices", "prediction"]).default("crypto"),
      })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<{ id: string }> => {
    const { requireHolder } = await import("@/lib/holder-policy.server");
    await requireHolder(context.userId);
    const { takeProfitShortfall } = await import("@/domain/fees");
    for (const [i, rule] of data.rules.entries()) {
      const tp = takeProfitShortfall(rule.take_profit_pct, slippageBps(rule));
      if (tp) throw new Error(`Rule ${i + 1} (${rule.asset}): the ${tp}. Raise the take-profit or lower slippage_bps.`);
    }
    const { categoryRulesProblem, categoryForGroup } = await import("@/domain/category-rules");
    const noStop = categoryRulesProblem(categoryForGroup(data.category), data.rules);
    if (noStop) throw new Error(noStop);
    const { insertUserStrategy } = await import("@/lib/strategy-store.server");
    const { id } = await insertUserStrategy(context.userId, data);
    return { id };
  });

/**
 * Edit the numbers of one of the caller's own strategies: entry edge %,
 * stop-loss %, take-profit %, trailing %, stake, max open and daily cap.
 * Applied to every rule and re-validated on the server against the same
 * schema as an upload; Perfect Pullback and Short (paper) have their own
 * settings and are refused here.
 */
export const setStrategyNumbers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        numbers: z.object({
          spot_edge_floor_points: z.number().finite(),
          stop_loss_pct: z.number().finite().nullable(),
          take_profit_pct: z.number().finite().nullable(),
          trailing_stop_pct: z.number().finite().nullable(),
          max_stake_usd: z.number().finite(),
          max_open_positions: z.number().finite(),
          daily_cap_usd: z.number().finite(),
        }),
      })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<{ ok: true } | { ok: false; reason: string }> => {
    const { requireHolder } = await import("@/lib/holder-policy.server");
    await requireHolder(context.userId);
    const { setRuleNumbers } = await import("@/domain/stake");
    const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data: row, error } = await db
      .from("strategies")
      .select("params,kind")
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) return { ok: false, reason: "That strategy is not yours or no longer exists." };
    if (row.kind !== "reentry") return { ok: false, reason: "This strategy has its own settings." };
    const params = (row.params ?? {}) as Record<string, unknown>;
    const change = setRuleNumbers(readRules(row.params), data.numbers);
    if (!change.ok) return change;
    const { categoryRulesProblem, categoryOfStrategy } = await import("@/domain/category-rules");
    const noStop = categoryRulesProblem(categoryOfStrategy(row.kind, row.params), change.rules);
    if (noStop) return { ok: false, reason: noStop };
    const { error: upd } = await db
      .from("strategies")
      .update({ params: { ...params, rules: change.rules } as never })
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (upd) throw new Error(upd.message);
    return { ok: true };
  });

/**
 * Edit every setting a Re-entry or User data strategy's evaluator reads (see
 * REENTRY_PARAMS). Applied to every rule, re-validated against the same rule
 * schema as an upload, then the spot save checks: the stake fits the daily
 * cap and a take-profit clears fees plus slippage. Owner-scoped.
 */
export const setStrategyParams = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        values: z.record(z.string(), z.unknown()),
        detail: z.enum(["holder changed strategy settings", "holder applied risk-review suggestions"]).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<{ ok: true } | { ok: false; reason: string }> => {
    const { requireHolder } = await import("@/lib/holder-policy.server");
    await requireHolder(context.userId);
    const { saveReentryValues } = await import("@/lib/strategy-store.server");
    const r = await saveReentryValues(context.userId, data.id, data.values, data.detail ?? "holder changed strategy settings");
    return r.ok ? { ok: true } : r;
  });

/** Edit a saved Perfect Pullback strategy: every checklist and exit setting plus its caps. */
export const setPullbackSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ id: z.string().uuid(), params: z.unknown(), caps: z.unknown() }).parse(data))
  .handler(async ({ data, context }): Promise<{ ok: true } | { ok: false; reason: string }> => {
    const { requireHolder } = await import("@/lib/holder-policy.server");
    await requireHolder(context.userId);
    const p = pullbackParamsSchema.safeParse(data.params);
    if (!p.success) return { ok: false, reason: p.error.issues.map((i) => `${i.path.join(".") || "settings"}: ${i.message}`)[0] ?? "Those settings are not valid." };
    const c = pullbackCaps.safeParse(data.caps);
    if (!c.success) return { ok: false, reason: c.error.issues.map((i) => `${i.path.join(".") || "caps"}: ${i.message}`)[0] ?? "Those caps are not valid." };
    if (c.data.daily_cap_usd < c.data.max_stake_usd) return { ok: false, reason: "The daily cap must be at least one trade's stake." };
    const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data: row } = await db.from("strategies").select("params,kind").eq("id", data.id).eq("user_id", context.userId).maybeSingle();
    if (!row) return { ok: false, reason: "That strategy is not yours or no longer exists." };
    if (row.kind !== "pullback") return { ok: false, reason: "That is not a Perfect Pullback strategy." };
    const params = (row.params ?? {}) as Record<string, unknown>;
    const { error } = await db
      .from("strategies")
      .update({ params: { ...params, rules: pullbackRules(p.data, c.data), pullback: p.data, caps: c.data } as never })
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Save a Short (paper) strategy. Not armed; it can only ever Go paper. */
export const saveShortStrategy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ params: z.unknown() }).parse(data))
  .handler(async ({ data, context }): Promise<{ id: string }> => {
    const { requireHolder } = await import("@/lib/holder-policy.server");
    await requireHolder(context.userId);
    const { shortParamsSchema, SHORT_NAME, SHORT_THEME } = await import("@/domain/short");
    const parsed = shortParamsSchema.safeParse(data.params);
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Those settings are not valid.");
    const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data: row, error } = await db
      .from("strategies")
      .insert({
        user_id: context.userId,
        name: SHORT_NAME,
        source: "house",
        kind: "short",
        raw_text: SHORT_THEME,
        params: (await import("@/domain/confluence-filters")).withConfluenceDefaults({ rules: [], short: parsed.data }) as never,
        armed: false,
        mode: "live",
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return { id: row.id };
  });

/** Edit a saved Short (paper) strategy's settings; re-validated on the server. */
export const setShortParams = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ id: z.string().uuid(), params: z.unknown() }).parse(data))
  .handler(async ({ data, context }): Promise<{ ok: true } | { ok: false; reason: string }> => {
    const { requireHolder } = await import("@/lib/holder-policy.server");
    await requireHolder(context.userId);
    const { shortParamsSchema } = await import("@/domain/short");
    const parsed = shortParamsSchema.safeParse(data.params);
    if (!parsed.success) return { ok: false, reason: parsed.error.issues[0]?.message ?? "Those settings are not valid." };
    const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data: row } = await db.from("strategies").select("params,kind").eq("id", data.id).eq("user_id", context.userId).maybeSingle();
    if (!row) return { ok: false, reason: "That strategy is not yours or no longer exists." };
    if (row.kind !== "short") return { ok: false, reason: "That is not a Short (paper) strategy." };
    const params = (row.params ?? {}) as Record<string, unknown>;
    const { error } = await db.from("strategies").update({ params: { ...params, short: parsed.data } as never }).eq("id", data.id).eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Arming puts the strategy on the schedule: the cron picks the holder up from here. */
async function ensureSchedule(
  supabase: import("@supabase/supabase-js").SupabaseClient<
    import("@/integrations/supabase/types").Database
  >,
  userId: string,
) {
  const { data: current } = await supabase
    .from("automation_settings")
    .select("interval_minutes,venue")
    .eq("user_id", userId)
    .maybeSingle();
  const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  const { error } = await db.from("automation_settings").upsert(
    {
      user_id: userId,
      enabled: true,
      interval_minutes: current?.interval_minutes ?? 15,
      mode: "live",
      venue: current?.venue ?? "both",
    },
    { onConflict: "user_id" },
  );
  if (error) throw new Error(error.message);
}

/**
 * The amount the TEMP spends on one buy. Applied to every rule of the
 * holder's own strategy; every other field, the daily cap included, is kept.
 * Spot is buy-only: this sets the size of a buy, never a short.
 */
export const setStrategyStake = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ id: z.string().uuid(), usd: z.number().finite() }).parse(data),
  )
  .handler(async ({ data, context }): Promise<{ ok: true; usd: number } | { ok: false; reason: string }> => {
    const { requireHolder } = await import("@/lib/holder-policy.server");
    await requireHolder(context.userId);
    const { setPerTradeStake } = await import("@/domain/stake");
    const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data: row, error } = await db
      .from("strategies")
      .select("params,kind")
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) return { ok: false, reason: "That strategy is not yours or no longer exists." };
    const params = (row.params ?? {}) as Record<string, unknown>;
    const change = setPerTradeStake(readRules(row.params), data.usd);
    if (!change.ok) return change;
    if (row.kind === "reentry") {
      const { categoryRulesProblem, categoryOfStrategy } = await import("@/domain/category-rules");
      const noStop = categoryRulesProblem(categoryOfStrategy(row.kind, row.params), change.rules);
      if (noStop) return { ok: false, reason: noStop };
    }
    const { error: upd } = await db
      .from("strategies")
      .update({ params: { ...params, rules: change.rules } as never })
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (upd) throw new Error(upd.message);
    return { ok: true, usd: change.rules[0]!.max_stake_usd };
  });

/**
 * Which side of the recent average a spot buy may enter on: dip, breakout or
 * both. Applied to every rule of the holder's own strategy; nothing else
 * changes. Perfect Pullback has its own entry checks and is refused here.
 */
export const setStrategyEntry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ id: z.string().uuid(), entry: z.enum(["dip", "breakout", "both"]) }).parse(data),
  )
  .handler(async ({ data, context }): Promise<{ ok: true; entry: "dip" | "breakout" | "both" } | { ok: false; reason: string }> => {
    const { requireHolder } = await import("@/lib/holder-policy.server");
    await requireHolder(context.userId);
    const { setSpotEntry } = await import("@/domain/stake");
    const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data: row, error } = await db
      .from("strategies")
      .select("params,kind")
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) return { ok: false, reason: "That strategy is not yours or no longer exists." };
    if (row.kind !== "reentry") return { ok: false, reason: "This strategy uses its own entry checks." };
    const params = (row.params ?? {}) as Record<string, unknown>;
    const change = setSpotEntry(readRules(row.params), data.entry);
    if (!change.ok) return change;
    const { categoryRulesProblem, categoryOfStrategy } = await import("@/domain/category-rules");
    const noStop = categoryRulesProblem(categoryOfStrategy(row.kind, row.params), change.rules);
    if (noStop) return { ok: false, reason: noStop };
    const { error: upd } = await db
      .from("strategies")
      .update({ params: { ...params, rules: change.rules } as never })
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (upd) throw new Error(upd.message);
    return { ok: true, entry: data.entry };
  });


/**
 * The RSI levels on every rule of one of the caller's strategies. Applies
 * from the next run; nothing else changes. Perfect Pullback is refused: it
 * has its own entry checklist and exits.
 */
export const setStrategyRsi = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ id: z.string().uuid(), buyBelow: z.number().finite(), sellAbove: z.number().finite() }).parse(data),
  )
  .handler(async ({ data, context }): Promise<{ ok: true } | { ok: false; reason: string }> => {
    const { requireHolder } = await import("@/lib/holder-policy.server");
    await requireHolder(context.userId);
    const { setRsiLevels } = await import("@/domain/stake");
    const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data: row, error } = await db
      .from("strategies")
      .select("params,kind")
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) return { ok: false, reason: "That strategy is not yours or no longer exists." };
    if (row.kind !== "reentry") return { ok: false, reason: "This strategy uses its own entry checks and exits." };
    const params = (row.params ?? {}) as Record<string, unknown>;
    const change = setRsiLevels(readRules(row.params), data.buyBelow, data.sellAbove);
    if (!change.ok) return change;
    const { categoryRulesProblem, categoryOfStrategy } = await import("@/domain/category-rules");
    const noStop = categoryRulesProblem(categoryOfStrategy(row.kind, row.params), change.rules);
    if (noStop) return { ok: false, reason: noStop };
    const { error: upd } = await db
      .from("strategies")
      .update({ params: { ...params, rules: change.rules } as never })
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (upd) throw new Error(upd.message);
    return { ok: true };
  });

/**
 * Arming names the book. One strategy is armed at a time.
 */
export const setStrategyArmed = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        armed: z.boolean(),
        mode: z.literal("live"),
        autoExitAgreed: z.boolean().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<{ armed: boolean; mode: StrategyMode }> => {
    const { requireHolder } = await import("@/lib/holder-policy.server");
    await requireHolder(context.userId);
    const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    if (data.armed) {
      // A Pullback strategy sells on its own: the holder must agree to that first.
      const { data: target } = await db.from("strategies").select("kind,auto_exit_agreed_at,params").eq("id", data.id).eq("user_id", context.userId).maybeSingle();
      if (!target) throw new Error("That strategy is not yours.");
      // Every trade needs a stop: a rule strategy without one cannot be armed, paper or live.
      if (target.kind === "reentry") {
        const { categoryRulesProblem, categoryOfStrategy } = await import("@/domain/category-rules");
        const noStop = categoryRulesProblem(categoryOfStrategy(target.kind, target.params), readRules(target.params));
        if (noStop) throw new Error(noStop.replace(/^Not saved: /, "Not armed: "));
      }
      if (target.kind === "pullback" && !target.auto_exit_agreed_at) {
        if (data.autoExitAgreed !== true) {
          throw new Error("Tick the agreement that stop-loss, trim and take-profit sells are placed automatically before arming this strategy.");
        }
        await db.from("strategies").update({ auto_exit_agreed_at: new Date().toISOString() }).eq("id", data.id).eq("user_id", context.userId);
      }
      // One transaction: every other strategy stands down as this one arms.
      const { data: ok, error } = await db.rpc("arm_strategy", { _user_id: context.userId, _strategy_id: data.id });
      if (error) throw new Error(error.message);
      if (!ok) throw new Error("That strategy is not yours.");
    } else {
      const { error } = await db
        .from("strategies")
        .update({ armed: false })
        .eq("id", data.id)
        .eq("user_id", context.userId);
      if (error) throw new Error(error.message);
    }
    if (data.armed) await ensureSchedule(context.supabase, context.userId);
    return { armed: data.armed, mode: data.mode };
  });

/**
 * The house strategy. A holder who does not want to write rules picks one of
 * three, and it is stored as the file it would have been and armed at once.
 * The rows are visible on the strategy page like any other file.
 */
export const useHouseStrategy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        preset: z.enum(["cautious", "balanced", "aggressive"]),
        limits: z.object({ stakeUsd: z.number(), dailyCapUsd: z.number() }).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<{ id: string; name: string }> => {
    const { requireHolder } = await import("@/lib/holder-policy.server");
    await requireHolder(context.userId);
    if (data.limits) {
      const { limitsProblem } = await import("@/domain/presets");
      const problem = limitsProblem(data.limits);
      if (problem) throw new Error(problem);
    }
    return armHousePreset(context.supabase, context.userId, data.preset, data.limits);
  });

/**
 * Arm one house strategy, standing every other one down, and make sure the
 * schedule exists. Used by the Strategy page and by Automatic when nothing is
 * armed yet.
 */
export async function armHousePreset(
  supabase: import("@supabase/supabase-js").SupabaseClient<
    import("@/integrations/supabase/types").Database
  >,
  userId: string,
  preset: "cautious" | "balanced" | "aggressive",
  limits?: import("@/domain/presets").PresetLimits,
): Promise<{ id: string; name: string }> {
  const { PRESETS, presetCsv, presetRules } = await import("@/domain/presets");
  const shape = PRESETS[preset];
  const rules = presetRules(preset, limits);
  const own = limits
    ? ` Limits set by the holder: $${limits.stakeUsd} a trade, $${limits.dailyCapUsd} a day.`
    : "";

  // Strategy writes go through server code only; the caller's client is used for nothing here.
  void supabase;
  const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  const { data: row, error } = await db
    .from("strategies")
    .insert({
      user_id: userId,
      name: shape.name,
      source: "house",
      raw_csv: presetCsv(preset, limits),
      raw_text: shape.detail + own,
      params: (await import("@/domain/confluence-filters")).withConfluenceDefaults({ rules, preset, ...(limits ? { limits } : {}) }) as never,
      armed: false,
      mode: "live",
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  // One strategy is armed at a time: armed and the others stood down atomically.
  const { error: armError } = await db.rpc("arm_strategy", { _user_id: userId, _strategy_id: row.id });
  if (armError) throw new Error(armError.message);
  await ensureSchedule(db, userId);

  return { id: row.id, name: shape.name };
}

/** Caps for a Pullback strategy, one rule per asset, checked by the shared rule checker. */
const pullbackCaps = z.object({
  max_stake_usd: z.number().finite().positive().max(10_000),
  daily_cap_usd: z.number().finite().positive().max(100_000),
  max_open_positions: z.number().int().positive().max(20).nullable(),
  min_account_balance_usd: z.number().finite().min(0).max(10_000_000).nullable().default(null),
  slippage_bps: z.number().finite().min(0).max(500),
  min_liquidity_usd: z.number().finite().min(0),
  min_volume24h_usd: z.number().finite().min(0),
  max_symbol_exposure_usd: z.number().finite().positive().max(100_000).nullable().default(null),
  max_bucket_exposure_usd: z.number().finite().positive().max(100_000).nullable().default(null),
});

export function pullbackRules(params: import("@/domain/pullback").PullbackParams, caps: z.infer<typeof pullbackCaps>): StrategyRule[] {
  return params.assets.map((asset) => ({
    asset,
    direction: "any" as const,
    min_days: 0,
    max_days: 0,
    min_liquidity_usd: caps.min_liquidity_usd,
    min_volume24h_usd: caps.min_volume24h_usd,
    edge_floor_points: 0,
    max_stake_usd: caps.max_stake_usd,
    max_shares: 1_000_000,
    outcome: "auto" as const,
    max_open_positions: caps.max_open_positions,
    min_account_balance_usd: caps.min_account_balance_usd,
    daily_cap_usd: caps.daily_cap_usd,
    slippage_points: 0,
    slippage_bps: caps.slippage_bps,
    notes: `${PULLBACK_NAME}: ${asset}`,
    max_symbol_exposure_usd: caps.max_symbol_exposure_usd ?? null,
    take_profit_pct: null,
    stop_loss_pct: null,
    trailing_stop_pct: null,
    max_hold_hours: null,
    venue: null,
    spot_entry: "dip",
    // Perfect Pullback has its own entry checklist and exits: RSI is off.
    rsi_buy_below: 0,
    rsi_sell_above: 100,
    max_bucket_exposure_usd: caps.max_bucket_exposure_usd ?? null,
    spot_edge_floor_points: 0,
  }));
}

/** Save a Perfect Pullback strategy. It is not armed: arming needs the auto-exit agreement. */
export const savePullbackStrategy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ params: z.unknown(), caps: z.unknown() }).parse(data))
  .handler(async ({ data: raw, context }): Promise<{ id: string }> => {
    const { requireHolder } = await import("@/lib/holder-policy.server");
    await requireHolder(context.userId);
    const p = pullbackParamsSchema.safeParse(raw.params);
    if (!p.success) throw new Error(p.error.issues.map((i) => `${i.path.join(".") || "settings"}: ${i.message}`)[0] ?? "Those settings are not valid.");
    const c = pullbackCaps.safeParse(raw.caps);
    if (!c.success) throw new Error(c.error.issues.map((i) => `${i.path.join(".") || "caps"}: ${i.message}`)[0] ?? "Those caps are not valid.");
    const data = { params: p.data, caps: c.data };
    if (data.caps.daily_cap_usd < data.caps.max_stake_usd) throw new Error("The daily cap must be at least one trade's stake.");
    const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const rules = pullbackRules(data.params, data.caps);
    const { data: row, error } = await db
      .from("strategies")
      .insert({
        user_id: context.userId,
        name: PULLBACK_NAME,
        source: "house",
        kind: "pullback",
        raw_text: PULLBACK_THEME,
        params: (await import("@/domain/confluence-filters")).withConfluenceDefaults({ rules, pullback: data.params, caps: data.caps }) as never,
        armed: false,
        mode: "live",
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return { id: row.id };
  });

/** Saves the confluence set only. It does not change gates, arming, or orders. */
export const setConfluenceFilters = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ id: z.string().uuid(), ids: z.array(z.string().max(80)).max(40) }).parse(data))
  .handler(async ({ data, context }): Promise<{ ok: true } | { ok: false; reason: string }> => {
    const { requireHolder } = await import("@/lib/holder-policy.server");
    await requireHolder(context.userId);
    const { DEFAULT_ON_FILTER_IDS, isDefaultOnFilter } = await import("@/domain/confluence-filters");
    const chosen = new Set(data.ids.filter((id) => isDefaultOnFilter(id)));
    const ids = DEFAULT_ON_FILTER_IDS.filter((id) => chosen.has(id));
    const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data: row, error } = await db.from("strategies").select("params").eq("id", data.id).eq("user_id", context.userId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) return { ok: false, reason: "That strategy is not yours or no longer exists." };
    const params = { ...((row.params ?? {}) as Record<string, unknown>), confluence_filters: [...ids] };
    const { error: upd } = await db.from("strategies").update({ params: params as never }).eq("id", data.id).eq("user_id", context.userId);
    if (upd) throw new Error(upd.message);
    return { ok: true };
  });
