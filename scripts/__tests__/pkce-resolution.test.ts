import { describe, expect, it } from "vitest";
import { build } from "rolldown";
import { PKCE_WEB_ENTRY, webCryptoPkce } from "../pkce-resolution";

describe("PKCE under the publishing runtime conditions", () => {
  it("bundles the SDK dependency with workerd conditions without externalizing it", async () => {
    const plugin = webCryptoPkce();
    const result = await build({
      input: "virtual:pkce-check",
      resolve: { conditionNames: ["workerd", "worker", "production", "wasm", "unwasm", "import"] },
      plugins: [
        { name: "test-entry", resolveId: (id) => id === "virtual:pkce-check" ? id : null, load: (id) => id === "virtual:pkce-check" ? 'export { default, generateChallenge, verifyChallenge } from "pkce-challenge";' : null },
        { name: plugin.name, resolveId: (id) => id === "pkce-challenge" ? PKCE_WEB_ENTRY : null },
      ],
      output: { format: "esm" },
      write: false,
    });
    const chunk = result.output.find((entry) => entry.type === "chunk");
    expect(chunk?.type).toBe("chunk");
    if (!chunk || chunk.type !== "chunk") throw new Error("PKCE bundle missing");
    expect(chunk.imports).toEqual([]);
    const pkce = await import(`data:text/javascript;base64,${Buffer.from(chunk.code).toString("base64")}`);
    // RFC 7636 appendix B, protecting the existing S256 behavior.
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    expect(await pkce.generateChallenge(verifier)).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    expect(await pkce.verifyChallenge(verifier, "wrong-challenge")).toBe(false);
    const pair = await pkce.default();
    expect(pair.code_verifier).toHaveLength(43);
    expect(await pkce.verifyChallenge(pair.code_verifier, pair.code_challenge)).toBe(true);
  });
});