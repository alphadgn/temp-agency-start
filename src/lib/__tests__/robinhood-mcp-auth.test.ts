import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { openFromString, sealToString } from "@/lib/trading-crypto.server";

const fixtures = vi.hoisted(() => ({ origin: "https://tempagency.wtf", binding: "", pending: null as Record<string, unknown> | null, connection: null as Record<string, unknown> | null, lease: true, tokenPosts: [] as URLSearchParams[], discovered: 0 }));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => new Request(`${fixtures.origin}/settings`, { headers: { origin: fixtures.origin } }),
  getCookie: () => fixtures.binding,
  setCookie: (_key: string, value: string) => { fixtures.binding = value; },
}));
vi.mock("@/lib/robinhood-mcp.server", () => ({ discoverTools: async () => { fixtures.discovered++; return {}; } }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {
  from: (table: string) => {
    const q = { action: "", payload: {} as Record<string, unknown>, filters: {} as Record<string, unknown>,
      select: () => q, eq: (key: string, value: unknown) => { q.filters[key] = value; return q; },
      delete: () => { q.action = "delete"; return q; },
      update: (payload: Record<string, unknown>) => { q.action = "update"; q.payload = payload; return q; },
      insert: async (payload: Record<string, unknown>) => { fixtures.pending = payload; return { error: null }; },
      upsert: async (payload: Record<string, unknown>) => { fixtures.connection = payload; return { error: null }; },
      maybeSingle: async () => ({ data: fixtures.connection, error: null }),
      then: (resolve: (value: unknown) => unknown) => {
        if (q.action === "delete") { if (table.endsWith("pending")) fixtures.pending = null; else fixtures.connection = null; }
        if (q.action === "update" && fixtures.connection) Object.assign(fixtures.connection, q.payload);
        return Promise.resolve({ data: fixtures.connection ? [{ user_id: "holder" }] : [], error: null }).then(resolve);
      },
    };
    return q;
  },
  rpc: async (fn: string, args: Record<string, string>) => {
    if (fn === "claim_robinhood_mcp_refresh") return { data: fixtures.lease, error: null };
    const p = fixtures.pending;
    if (!p || p['state_hash'] !== args['p_hash'] || p['browser_hash'] !== args['p_browser_hash'] || Date.parse(String(p['expires_at'])) <= Date.now()) return { data: [], error: null };
    fixtures.pending = null;
    return { data: [p], error: null };
  },
} }));
const metadata = { issuer: "https://agent.robinhood.com/mcp/trading", authorization_endpoint: "https://robinhood.com/oauth", token_endpoint: "https://api.robinhood.com/oauth2/token/", registration_endpoint: "https://agent.robinhood.com/oauth/trading/register", code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], scopes_supported: ["internal"] };
const json = (data: unknown) => new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });
beforeEach(() => {
  vi.stubEnv("TRADING_KEY_ENCRYPTION_KEY", "unit-test-only-encryption-key");
  Object.assign(fixtures, { origin: "https://tempagency.wtf", binding: "", pending: null, connection: null, lease: true, tokenPosts: [], discovered: 0 });
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/mcp/trading") && init?.method === "POST") return new Response(null, { status: 401, headers: { "WWW-Authenticate": 'Bearer resource_metadata="https://agent.robinhood.com/.well-known/oauth-protected-resource/mcp/trading"' } });
    if (url.includes("oauth-protected-resource")) return json({ resource: metadata.issuer, authorization_servers: [metadata.issuer] });
    if (url.includes("oauth-authorization-server")) return json(metadata);
    if (url === metadata.registration_endpoint) {
      const body = JSON.parse(String(init?.body));
      expect(body.redirect_uris).toEqual(["https://tempagency.wtf/api/robinhood-mcp/callback"]);
      expect(body.token_endpoint_auth_method).toBe("none");
      return json({ client_id: "registered-public-client", token_endpoint_auth_method: "none" });
    }
    if (url === metadata.token_endpoint) {
      fixtures.tokenPosts.push(new URLSearchParams(String(init?.body)));
      return json({ access_token: "test-access", refresh_token: "test-rotated-refresh", token_type: "Bearer", expires_in: 3600 });
    }
    throw new Error("Unexpected request");
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe("Robinhood OAuth credential boundary", () => {
  it("discovers metadata, dynamically registers HTTPS, encrypts PKCE, and exchanges once", async () => {
    const { startConnect, completeConnect } = await import("@/lib/robinhood-mcp-auth.server");
    const started = await startConnect("holder");
    expect(Object.keys(started)).toEqual(["authorizationUrl"]);
    const url = new URL(started.authorizationUrl);
    const pending = fixtures.pending;
    expect(pending?.['user_id']).toBe("holder");
    const verifier = openFromString(String(pending?.['verifier_enc']));
    expect(url.searchParams.get("code_challenge")).toBe(createHash("sha256").update(verifier).digest("base64url"));
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(String(pending?.['verifier_enc'])).not.toContain(verifier);
    const callback = new Request(`https://tempagency.wtf/api/robinhood-mcp/callback?state=${url.searchParams.get("state")}&code=test-code&iss=${encodeURIComponent(metadata.issuer)}`);
    expect(await completeConnect(callback)).toContain("robinhood_mcp=connected#robinhood");
    expect(fixtures.discovered).toBe(1);
    expect(fixtures.tokenPosts[0]?.get("code_verifier")).toBe(verifier);
    expect(String(fixtures.connection?.['tokens_enc'])).not.toContain("test-access");
    expect(JSON.parse(openFromString(String(fixtures.connection?.['tokens_enc']))).refresh_token).toBe("test-rotated-refresh");
    await expect(completeConnect(callback)).rejects.toThrow();
    expect(fixtures.tokenPosts).toHaveLength(1);
  });
  it("rejects mismatched browser state without exchanging the code", async () => {
    const { startConnect, completeConnect } = await import("@/lib/robinhood-mcp-auth.server");
    const { authorizationUrl } = await startConnect("holder");
    fixtures.binding = "different-browser";
    await expect(completeConnect(new Request(`https://tempagency.wtf/api/robinhood-mcp/callback?state=${new URL(authorizationUrl).searchParams.get("state")}&code=test`))).rejects.toThrow("expired");
    expect(fixtures.tokenPosts).toHaveLength(0);
  });
  it("does not register localhost or fall back to a different callback origin", async () => {
    const { startConnect } = await import("@/lib/robinhood-mcp-auth.server");
    fixtures.origin = "http://localhost:8080";
    await expect(startConnect("holder")).rejects.toThrow("HTTPS");
    expect(fixtures.pending).toBeNull();
  });
  it("rotates and encrypts refresh tokens under a server lease", async () => {
    const { accessToken } = await import("@/lib/robinhood-mcp-auth.server");
    fixtures.connection = { user_id: "holder", tokens_enc: sealToString(JSON.stringify({ access_token: "old-access", refresh_token: "old-refresh", token_type: "Bearer", expires_in: 3600 })), expires_at: new Date(0).toISOString(), metadata, client_id: "client" };
    expect(await accessToken("holder")).toBe("test-access");
    expect(fixtures.tokenPosts[0]?.get("refresh_token")).toBe("old-refresh");
    expect(JSON.parse(openFromString(String(fixtures.connection['tokens_enc']))).refresh_token).toBe("test-rotated-refresh");
    expect(fixtures.connection['refresh_lease_until']).toBeNull();
  });
  it("disconnect deletes stored tokens without needing a revocation endpoint", async () => {
    const { disconnectMcp } = await import("@/lib/robinhood-mcp-auth.server");
    fixtures.connection = { metadata, tokens_enc: sealToString("unused") };
    await expect(disconnectMcp("holder")).resolves.toMatchObject({ ok: true });
    expect(fixtures.connection).toBeNull();
  });
  it("never sends OAuth credentials to an untrusted metadata host", async () => {
    const { robinhoodEndpoint } = await import("@/lib/robinhood-mcp-auth.server");
    expect(() => robinhoodEndpoint("https://robinhood.com.attacker.test/token")).toThrow("untrusted");
    expect(() => robinhoodEndpoint("http://api.robinhood.com/token")).toThrow("untrusted");
    expect(() => robinhoodEndpoint("https://localhost/token")).toThrow("untrusted");
  });
});