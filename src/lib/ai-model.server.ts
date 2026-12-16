import {
  activeGptModel,
  checkGptModel,
  configuredGptModel,
  GPT_MODEL_ENV,
  type CatalogModel,
  type ModelCheck,
} from "@/domain/ai-model";

/** The catalogue is read at most once a day from the desk cron; admins can also ask for a check. */
const CHECK_EVERY_MS = 24 * 3_600_000;

async function admin() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

function configured(): string {
  return configuredGptModel(process.env[GPT_MODEL_ENV]);
}

export interface StoredModelCheck {
  readonly checkedAt: string;
  readonly configuredModel: string;
  readonly activeModel: string;
  readonly latestModel: string | null;
  readonly configuredServed: boolean | null;
  readonly error: string | null;
}

async function newestCheck(onlyOk: boolean): Promise<StoredModelCheck | null> {
  const db = await admin();
  let q = db
    .from("ai_model_checks")
    .select("checked_at,configured_model,active_model,latest_model,configured_served,error")
    .order("checked_at", { ascending: false })
    .limit(1);
  if (onlyOk) q = q.is("error", null);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const r = data?.[0];
  return r
    ? {
        checkedAt: r.checked_at,
        configuredModel: r.configured_model,
        activeModel: r.active_model,
        latestModel: r.latest_model,
        configuredServed: r.configured_served,
        error: r.error,
      }
    : null;
}

/** The one place a feature asks which GPT model to call. Never throws: an unreadable check means the configured model. */
export async function resolveGptModel(): Promise<string> {
  const want = configured();
  try {
    return activeGptModel(want, await newestCheck(true));
  } catch (e) {
    console.error("[ai-model]", e instanceof Error ? e.message : e);
    return want;
  }
}

export interface ModelCatalog {
  readonly models: CatalogModel[];
  readonly retired: string[];
}

/** Reads the workspace model catalogue. Refuses a public-only answer: it does not say what this workspace may call. */
export async function readGptCatalog(): Promise<ModelCatalog> {
  const { listModels } = await import("@lovable.dev/ai-gateway");
  const list = await listModels();
  if (list.workspace_models !== "included")
    throw new Error("The model catalogue did not include this workspace's models.");
  return {
    models: list.data
      .filter((m) => m.id.startsWith("openai/gpt-"))
      .map((m) => ({
        id: m.id,
        surfaces: [...m.supported_surfaces],
        deprecated: m.deprecated === true,
      })),
    retired: (list.retired_models ?? []).map((m) => m.id),
  };
}

export type ModelCheckResult =
  | { ok: true; check: ModelCheck; configured: string }
  | { ok: false; error: string; configured: string };

/** One catalogue check: stored, logged, and admins told once per newer model or per model that stopped being served. */
export async function runModelCheck(
  read: () => Promise<ModelCatalog> = readGptCatalog,
): Promise<ModelCheckResult> {
  const want = configured();
  const db = await admin();
  const { logSystemEvent, adminAndSuperAdminUserIds } = await import("@/lib/admin.server");
  let catalog: ModelCatalog;
  try {
    catalog = await read();
  } catch (e) {
    const error = (e instanceof Error ? e.message : "The model catalogue could not be read.").slice(
      0,
      300,
    );
    await db.from("ai_model_checks").insert({ configured_model: want, active_model: want, error });
    await logSystemEvent("ai_model", false, error);
    return { ok: false, error, configured: want };
  }
  const check = checkGptModel(want, catalog.models, catalog.retired);
  const { error: saveError } = await db.from("ai_model_checks").insert({
    configured_model: want,
    active_model: check.active,
    latest_model: check.latest,
    configured_served: check.configuredServed,
    catalog: catalog.models.map((m) => m.id) as never,
  });
  if (saveError) console.error("[ai-model]", saveError.message);
  await logSystemEvent(
    "ai_model",
    check.configuredServed,
    `configured ${want}, active ${check.active}, latest ${check.latest ?? "none"}`,
  );
  if (check.newerAvailable || !check.configuredServed) {
    const { notify } = await import("@/lib/notify.server");
    for (const userId of await adminAndSuperAdminUserIds()) {
      if (!check.configuredServed) {
        await notify(userId, {
          event: { kind: "ai_model" },
          title: "The configured AI model is no longer served",
          body: `${want} is not in the workspace catalogue. The Help Desk and risk review are using ${check.active} until the setting is changed.`,
          link: "/admin#ai-model",
          dedupeKey: `ai-model-unserved:${want}`,
        });
      }
      if (check.newerAvailable && check.latest) {
        await notify(userId, {
          event: { kind: "ai_model" },
          title: "A newer GPT model is available",
          body: `${check.latest} is available. The app is set to ${want}. Open Admin, AI model to see how to switch.`,
          link: "/admin#ai-model",
          dedupeKey: `ai-model-newer:${check.latest}`,
        });
      }
    }
  }
  return { ok: true, check, configured: want };
}

export async function runModelCheckIfDue(now = Date.now()): Promise<{ ran: boolean }> {
  const last = await newestCheck(false);
  if (last && now - Date.parse(last.checkedAt) < CHECK_EVERY_MS) return { ran: false };
  await runModelCheck();
  return { ran: true };
}

export interface AiModelStatus {
  readonly configured: string;
  readonly overridden: boolean;
  readonly active: string;
  readonly last: StoredModelCheck | null;
}

export async function aiModelStatus(): Promise<AiModelStatus> {
  const want = configured();
  const last = await newestCheck(false).catch(() => null);
  const lastOk = last && !last.error ? last : await newestCheck(true).catch(() => null);
  return {
    configured: want,
    overridden: (process.env[GPT_MODEL_ENV] ?? "").trim() === want,
    active: activeGptModel(want, lastOk),
    last,
  };
}
