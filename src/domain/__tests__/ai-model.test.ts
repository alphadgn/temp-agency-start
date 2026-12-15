import { describe, expect, it } from "vitest";
import {
  DEFAULT_GPT_MODEL,
  FALLBACK_GPT_MODEL,
  activeGptModel,
  checkGptModel,
  configuredGptModel,
  latestGptModel,
  parseGptModel,
  type CatalogModel,
} from "@/domain/ai-model";

const m = (
  id: string,
  surfaces = ["chat-completions", "responses"],
  deprecated = false,
): CatalogModel => ({ id, surfaces, deprecated });
const catalog = [
  m("openai/gpt-6-astra"),
  m("openai/gpt-6.1-terra"),
  m("openai/gpt-6.2-astra"),
  m("openai/gpt-6.3-astra"),
  m("openai/gpt-6.2-sol"),
  m("openai/gpt-image-2", ["image-generation"]),
];

describe("GPT model selection", () => {
  it("defaults to GPT-6.3 Astra and falls back to GPT-6 Astra", () => {
    expect(DEFAULT_GPT_MODEL).toBe("openai/gpt-6.3-astra");
    expect(FALLBACK_GPT_MODEL).toBe("openai/gpt-6-astra");
  });
  it("uses a valid override and ignores an empty or mistyped one", () => {
    expect(configuredGptModel("openai/gpt-6.2-astra")).toBe("openai/gpt-6.2-astra");
    expect(configuredGptModel(" openai/gpt-7-astra ")).toBe("openai/gpt-7-astra");
    for (const bad of [
      undefined,
      null,
      "",
      "  ",
      "gpt-6.3",
      "openai/gpt-image-2",
      "anthropic/claude-opus-5",
    ])
      expect(configuredGptModel(bad)).toBe(DEFAULT_GPT_MODEL);
  });
  it("reads versions and finds the newest model in a tier", () => {
    expect(parseGptModel("openai/gpt-6.3-astra")).toEqual({ major: 6, minor: 3, tier: "astra" });
    expect(parseGptModel("openai/gpt-6-astra")).toEqual({ major: 6, minor: 0, tier: "astra" });
    expect(latestGptModel(catalog, "astra")).toBe("openai/gpt-6.3-astra");
    expect(latestGptModel(catalog, "sol")).toBe("openai/gpt-6.2-sol");
    expect(
      latestGptModel(
        [
          ...catalog,
          m("openai/gpt-7-astra", ["responses"], true),
          m("openai/gpt-6.4-astra", ["chat-completions"]),
        ],
        "astra",
      ),
    ).toBe("openai/gpt-6.3-astra");
  });
  it("reports a newer model without switching to it", () => {
    const now = checkGptModel(DEFAULT_GPT_MODEL, catalog, []);
    expect(now).toEqual({
      configuredServed: true,
      active: DEFAULT_GPT_MODEL,
      latest: "openai/gpt-6.3-astra",
      newerAvailable: false,
    });
    const later = checkGptModel(
      DEFAULT_GPT_MODEL,
      [...catalog, m("openai/gpt-6.4-astra"), m("openai/gpt-7-astra")],
      [],
    );
    expect(later).toMatchObject({
      configuredServed: true,
      active: DEFAULT_GPT_MODEL,
      latest: "openai/gpt-7-astra",
      newerAvailable: true,
    });
  });
  it("falls back only when the configured model is not served", () => {
    const gone = checkGptModel(
      DEFAULT_GPT_MODEL,
      catalog.filter((c) => c.id !== DEFAULT_GPT_MODEL),
      [],
    );
    expect(gone).toMatchObject({ configuredServed: false, active: FALLBACK_GPT_MODEL });
    expect(checkGptModel(DEFAULT_GPT_MODEL, catalog, [DEFAULT_GPT_MODEL])).toMatchObject({
      configuredServed: false,
      active: FALLBACK_GPT_MODEL,
    });
    expect(checkGptModel(DEFAULT_GPT_MODEL, [], [])).toMatchObject({
      configuredServed: false,
      active: DEFAULT_GPT_MODEL,
    });
  });
  it("resolves the model to call from the last successful check", () => {
    expect(activeGptModel(DEFAULT_GPT_MODEL, null)).toBe(DEFAULT_GPT_MODEL);
    expect(
      activeGptModel(DEFAULT_GPT_MODEL, {
        configuredModel: DEFAULT_GPT_MODEL,
        activeModel: DEFAULT_GPT_MODEL,
        configuredServed: true,
      }),
    ).toBe(DEFAULT_GPT_MODEL);
    expect(
      activeGptModel(DEFAULT_GPT_MODEL, {
        configuredModel: DEFAULT_GPT_MODEL,
        activeModel: FALLBACK_GPT_MODEL,
        configuredServed: false,
      }),
    ).toBe(FALLBACK_GPT_MODEL);
    expect(
      activeGptModel("openai/gpt-7-astra", {
        configuredModel: DEFAULT_GPT_MODEL,
        activeModel: FALLBACK_GPT_MODEL,
        configuredServed: false,
      }),
    ).toBe("openai/gpt-7-astra");
    expect(
      activeGptModel(DEFAULT_GPT_MODEL, {
        configuredModel: DEFAULT_GPT_MODEL,
        activeModel: DEFAULT_GPT_MODEL,
        configuredServed: null,
      }),
    ).toBe(DEFAULT_GPT_MODEL);
  });
});
