import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { getCookie, getRequest, setCookie } from "@tanstack/react-start/server";
import { ROBINHOOD_CALLBACK_PATH, ROBINHOOD_MCP_URL } from "@/domain/robinhood-mcp";
import { openFromString, sealToString } from "@/lib/trading-crypto.server";

const COOKIE = "rh_agentic_binding";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const metadataSchema = z.object({
  issuer: z.string(), authorization_endpoint: z.string(), token_endpoint: z.string(),
  registration_endpoint: z.string(), revocation_endpoint: z.string().optional(),
  scopes_supported: z.array(z.string()).optional(), code_challenge_methods_supported: z.array(z.string()),
  token_endpoint_auth_methods_supported: z.array(z.string()),
});
type Metadata = z.infer<typeof metadataSchema>;
const tokenSchema = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1).optional(), token_type: z.string(), expires_in: z.number().positive(), scope: z.string().optional() });

export function robinhoodEndpoint(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "https:" || (url.hostname !== "robinhood.com" && !url.hostname.endsWith(".robinhood.com")) || url.username || url.password || url.port || url.hash) throw new Error("Robinhood advertised an untrusted OAuth endpoint.");
  return url.href;
}
async function jsonFetch(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(robinhoodEndpoint(url), { ...init, redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Robinhood authorization request was refused (${response.status}). Check that Agentic Trading beta is enabled on your account.`);
  return response.json();
}
export async function discoverRobinhoodOAuth(): Promise<Metadata> {
  const challenge = await fetch(ROBINHOOD_MCP_URL, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "temp-agency", version: "1.0" } } }),
  });
  const advertised = challenge.headers.get("www-authenticate")?.match(/resource_metadata="([^"]+)"/)?.[1];
  if (!advertised) throw new Error("Robinhood did not advertise protected-resource metadata.");
  const resource = z.object({ resource: z.string(), authorization_servers: z.array(z.string()).min(1) }).parse(await jsonFetch(advertised));
  if (resource.resource !== ROBINHOOD_MCP_URL || resource.authorization_servers.length !== 1) throw new Error("Robinhood OAuth resource or authorization server is ambiguous.");
  const issuer = new URL(robinhoodEndpoint(resource.authorization_servers[0] ?? ""));
  const metadataUrl = `${issuer.origin}/.well-known/oauth-authorization-server${issuer.pathname === "/" ? "" : issuer.pathname}`;
  const metadata = metadataSchema.parse(await jsonFetch(metadataUrl));
  if (metadata.issuer !== issuer.href || !metadata.code_challenge_methods_supported.includes("S256") || !metadata.token_endpoint_auth_methods_supported.includes("none")) throw new Error("Robinhood OAuth must support public clients with PKCE S256.");
  for (const endpoint of [metadata.authorization_endpoint, metadata.token_endpoint, metadata.registration_endpoint, metadata.revocation_endpoint]) if (endpoint) robinhoodEndpoint(endpoint);
  return metadata;
}
function callbackUrl(): string {
  const request = getRequest();
  const candidate = request.headers.get("origin") ?? new URL(request.url).origin;
  const trusted = new Set(["https://tempagency.wtf", "https://www.tempagency.wtf", "https://temp-agency-start.lovable.app", "https://id-preview--60340ce7-be6d-4c5a-a682-85e559b063d5.lovable.app"]);
  // A cross-origin fallback would lose the HttpOnly binding cookie on return.
  if (!trusted.has(candidate)) throw new Error("Open Live Trading Settings on the HTTPS app before connecting Robinhood Agentic.");
  return `${candidate}${ROBINHOOD_CALLBACK_PATH}`;
}
export async function startConnect(userId: string) {
  const metadata = await discoverRobinhoodOAuth();
  const redirectUri = callbackUrl();
  const registration = z.object({ client_id: z.string().min(1), token_endpoint_auth_method: z.literal("none").optional() }).parse(await jsonFetch(metadata.registration_endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: "Temp Agency", redirect_uris: [redirectUri], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
  }));
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(32).toString("base64url");
  const binding = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  await supabaseAdmin.from("robinhood_mcp_pending").delete().eq("user_id", userId);
  const { error } = await supabaseAdmin.from("robinhood_mcp_pending").insert({ state_hash: hash(state), user_id: userId, browser_hash: hash(binding), verifier_enc: sealToString(verifier), client_id: registration.client_id, redirect_uri: redirectUri, metadata, expires_at: new Date(Date.now() + 10 * 60_000).toISOString() });
  if (error) throw new Error("Could not save pending Robinhood authorization.");
  setCookie(COOKIE, binding, { httpOnly: true, secure: true, sameSite: "lax", path: ROBINHOOD_CALLBACK_PATH, maxAge: 600 });
  const url = new URL(metadata.authorization_endpoint);
  url.search = new URLSearchParams({ response_type: "code", client_id: registration.client_id, redirect_uri: redirectUri, state, code_challenge: challenge, code_challenge_method: "S256", resource: ROBINHOOD_MCP_URL, ...(metadata.scopes_supported?.length ? { scope: metadata.scopes_supported.join(" ") } : {}) }).toString();
  return { authorizationUrl: url.href };
}
async function exchange(metadata: Metadata, body: URLSearchParams) {
  const tokens = tokenSchema.parse(await jsonFetch(metadata.token_endpoint, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body }));
  if (tokens.token_type.toLowerCase() !== "bearer") throw new Error("Robinhood returned an unsupported token type.");
  return tokens;
}
export async function completeConnect(request: Request): Promise<string> {
  const url = new URL(request.url);
  const state = z.string().min(32).max(256).parse(url.searchParams.get("state"));
  const binding = getCookie(COOKIE);
  if (!binding) throw new Error("Robinhood authorization browser binding is missing.");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.rpc("consume_robinhood_mcp_state", { p_hash: hash(state), p_browser_hash: hash(binding) });
  const pending = data?.[0];
  if (error || !pending) throw new Error("Robinhood authorization expired or was already used.");
  setCookie(COOKIE, "", { httpOnly: true, secure: true, sameSite: "lax", path: ROBINHOOD_CALLBACK_PATH, maxAge: 0 });
  if (new URL(pending.redirect_uri).origin !== url.origin) throw new Error("Robinhood callback origin does not match.");
  const metadata = metadataSchema.parse(pending.metadata);
  if (url.searchParams.has("error")) return `${new URL(pending.redirect_uri).origin}/live-trading?robinhood_mcp=denied#robinhood`;
  if (url.searchParams.get("iss") && url.searchParams.get("iss") !== metadata.issuer) throw new Error("Robinhood authorization issuer does not match.");
  const code = z.string().min(1).max(4096).parse(url.searchParams.get("code"));
  const tokens = await exchange(metadata, new URLSearchParams({ grant_type: "authorization_code", client_id: pending.client_id, redirect_uri: pending.redirect_uri, code, code_verifier: openFromString(pending.verifier_enc), resource: ROBINHOOD_MCP_URL }));
  if (!tokens.refresh_token) throw new Error("Robinhood did not issue an offline refresh token.");
  const { error: saveError } = await supabaseAdmin.from("robinhood_mcp_connections").upsert({ user_id: pending.user_id, client_id: pending.client_id, tokens_enc: sealToString(JSON.stringify(tokens)), metadata, expires_at: new Date(Date.now() + tokens.expires_in * 1000).toISOString(), tools: [], capabilities: {}, verified_at: null, refresh_lease_until: null, updated_at: new Date().toISOString() });
  if (saveError) throw new Error("Could not store encrypted Robinhood tokens.");
  const { discoverTools } = await import("@/lib/robinhood-mcp.server");
  try {
    await discoverTools(pending.user_id);
  } catch {
    return `${new URL(pending.redirect_uri).origin}/live-trading?robinhood_mcp=tools_unverified#robinhood`;
  }
  return `${new URL(pending.redirect_uri).origin}/live-trading?robinhood_mcp=connected#robinhood`;
}
export async function loadConnection(userId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.from("robinhood_mcp_connections").select("*").eq("user_id", userId).maybeSingle();
  if (error) throw new Error("Could not read Robinhood Agentic connection.");
  return data;
}
export async function accessToken(userId: string, forceRefresh = false): Promise<string> {
  const row = await loadConnection(userId);
  if (!row) throw new Error("Robinhood Agentic is not connected.");
  const tokens = tokenSchema.parse(JSON.parse(openFromString(row.tokens_enc)));
  if (!forceRefresh && Date.parse(row.expires_at) > Date.now() + 60_000) return tokens.access_token;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: claimed, error } = await supabaseAdmin.rpc("claim_robinhood_mcp_refresh", { p_user_id: userId });
  if (error) throw new Error("Could not lock Robinhood token refresh.");
  if (!claimed) {
    for (let attempt = 0; attempt < 8; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const fresh = await loadConnection(userId);
      if (!fresh) throw new Error("Robinhood Agentic was disconnected.");
      if (fresh.tokens_enc !== row.tokens_enc) return tokenSchema.parse(JSON.parse(openFromString(fresh.tokens_enc))).access_token;
    }
    throw new Error("Robinhood token refresh is already running. Try again shortly.");
  }
  try {
    // Read after acquiring the lease: a sibling may already have rotated the token.
    const current = await loadConnection(userId);
    if (!current) throw new Error("Robinhood Agentic was disconnected.");
    const currentTokens = tokenSchema.parse(JSON.parse(openFromString(current.tokens_enc)));
    if (current.tokens_enc !== row.tokens_enc) return currentTokens.access_token;
    if (!currentTokens.refresh_token) throw new Error("Reconnect Robinhood Agentic to obtain a refresh token.");
    const refreshed = await exchange(metadataSchema.parse(current.metadata), new URLSearchParams({ grant_type: "refresh_token", client_id: current.client_id, refresh_token: currentTokens.refresh_token, resource: ROBINHOOD_MCP_URL }));
    const next = { ...refreshed, refresh_token: refreshed.refresh_token ?? currentTokens.refresh_token };
    const { data: saved, error: saveError } = await supabaseAdmin.from("robinhood_mcp_connections").update({ tokens_enc: sealToString(JSON.stringify(next)), expires_at: new Date(Date.now() + next.expires_in * 1000).toISOString(), updated_at: new Date().toISOString() }).eq("user_id", userId).eq("tokens_enc", current.tokens_enc).select("user_id");
    if (saveError || !saved?.length) throw new Error("Robinhood token rotation could not be saved. Reconnect before retrying.");
    return next.access_token;
  } finally {
    await supabaseAdmin.from("robinhood_mcp_connections").update({ refresh_lease_until: null }).eq("user_id", userId);
  }
}
export async function disconnectMcp(userId: string) {
  const row = await loadConnection(userId);
  let revocation: "not_advertised" | "revoked" | "failed" = "not_advertised";
  if (row) {
    const metadata = metadataSchema.parse(row.metadata);
    if (metadata.revocation_endpoint) {
      revocation = "revoked";
      const tokens = tokenSchema.parse(JSON.parse(openFromString(row.tokens_enc)));
      for (const [type, token] of [["refresh_token", tokens.refresh_token], ["access_token", tokens.access_token]]) {
        if (!token || !type) continue;
        try {
          const response = await fetch(robinhoodEndpoint(metadata.revocation_endpoint), { method: "POST", redirect: "error", signal: AbortSignal.timeout(10000), headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token, token_type_hint: type, client_id: row.client_id }) });
          if (!response.ok) revocation = "failed";
        } catch { revocation = "failed"; }
      }
    }
  }
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const results = await Promise.all([supabaseAdmin.from("robinhood_mcp_connections").delete().eq("user_id", userId), supabaseAdmin.from("robinhood_mcp_pending").delete().eq("user_id", userId)]);
  if (results.some((r) => r.error)) throw new Error("Could not disconnect Robinhood Agentic.");
  return { ok: true, detail: revocation === "failed" ? "Stored tokens deleted. Robinhood revocation could not be confirmed." : revocation === "revoked" ? "Disconnected and tokens revoked." : "Disconnected. Robinhood does not advertise token revocation; stored tokens were deleted." };
}