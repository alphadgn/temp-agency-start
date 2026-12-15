/**
 * Which GPT model the app's AI features call. Pure: the server resolver and
 * the daily catalogue check both read these rules, so every feature names the
 * same model and a model the gateway stopped serving is never called blindly.
 */

/** The model used when no override is set. Checked against the gateway catalogue on 2026-12-15. */
export const DEFAULT_GPT_MODEL = "openai/gpt-6.3-astra";
/** Used only while the last catalogue check says the configured model is not served. */
export const FALLBACK_GPT_MODEL = "openai/gpt-6-astra";
/** Server setting that overrides the default without a code change. */
export const GPT_MODEL_ENV = "OPENAI_CHAT_MODEL";

export interface GptVersion {
  readonly major: number;
  readonly minor: number;
  readonly tier: string;
}

export interface CatalogModel {
  readonly id: string;
  readonly surfaces: readonly string[];
  readonly deprecated: boolean;
}

/** `openai/gpt-6.3-astra` gives 6, 3, astra. Anything else (images, speech, aliases) is not a chat GPT model. */
export function parseGptModel(id: string): GptVersion | null {
  const m = /^openai\/gpt-(\d+)(?:\.(\d+))?-([a-z]+)$/.exec(id.trim());
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2] ?? 0), tier: m[3] ?? "" };
}

/** The override when it names a GPT chat model; otherwise the default. A mistyped override never reaches the gateway. */
export function configuredGptModel(override: string | null | undefined): string {
  const value = (override ?? "").trim();
  return value && parseGptModel(value) ? value : DEFAULT_GPT_MODEL;
}

function newer(a: GptVersion, b: GptVersion): boolean {
  return a.major !== b.major ? a.major > b.major : a.minor > b.minor;
}

/** The highest version in one tier that the catalogue serves on Responses and has not deprecated. */
export function latestGptModel(catalog: readonly CatalogModel[], tier: string): string | null {
  let best: { id: string; v: GptVersion } | null = null;
  for (const model of catalog) {
    const v = parseGptModel(model.id);
    if (!v || v.tier !== tier || model.deprecated || !model.surfaces.includes("responses"))
      continue;
    if (!best || newer(v, best.v)) best = { id: model.id, v };
  }
  return best?.id ?? null;
}

export interface ModelCheck {
  /** False when the catalogue no longer lists the configured model on Responses, or lists it as retired. */
  readonly configuredServed: boolean;
  /** What the features call after this check. */
  readonly active: string;
  /** The newest model in the configured model's tier, or null when the catalogue has none. */
  readonly latest: string | null;
  readonly newerAvailable: boolean;
}

export function checkGptModel(
  configured: string,
  catalog: readonly CatalogModel[],
  retiredIds: readonly string[],
): ModelCheck {
  const served = (id: string) =>
    !retiredIds.includes(id) &&
    catalog.some((m) => m.id === id && m.surfaces.includes("responses"));
  const configuredServed = served(configured);
  const v = parseGptModel(configured);
  const latest = v ? latestGptModel(catalog, v.tier) : null;
  const latestV = latest ? parseGptModel(latest) : null;
  return {
    configuredServed,
    active: configuredServed || !served(FALLBACK_GPT_MODEL) ? configured : FALLBACK_GPT_MODEL,
    latest,
    newerAvailable: !!(v && latestV && newer(latestV, v)),
  };
}

/**
 * The model to call now. The fallback is used only when the newest successful
 * check was about this same configured model and found it not served; with no
 * check, a failed check or a changed override, the configured model stands.
 */
export function activeGptModel(
  configured: string,
  last: {
    readonly configuredModel: string;
    readonly activeModel: string;
    readonly configuredServed: boolean | null;
  } | null,
): string {
  if (!last || last.configuredModel !== configured || last.configuredServed !== false)
    return configured;
  return parseGptModel(last.activeModel) ? last.activeModel : configured;
}
