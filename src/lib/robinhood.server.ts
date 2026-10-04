import type {
  VenueAdapter,
  VenueCapability,
  VenueOrderRequest,
} from "@/domain/venue";

/**
 * Robinhood venue adapter. Same interface as Kraken (`src/domain/venue.ts`).
 *
 * Plug-in points (all server-only env vars, all optional):
 * - ROBINHOOD_CLI_BIN      path to a Robinhood CLI on a worker host
 * - ROBINHOOD_AGENT_URL    HTTPS worker that wraps the CLI
 * - ROBINHOOD_AGENT_TOKEN  bearer token for that worker
 * - ROBINHOOD_MCP_URL      a Robinhood MCP server
 *
 * Credentials live in `robinhood_credentials` (encrypted, service_role only).
 *
 * Until a transport is configured AND the holder has credentials, every call
 * that would touch an account refuses with a plain message. Nothing here
 * fakes a quote, a balance or a fill.
 */

export const ROBINHOOD_NOT_CONNECTED = "Robinhood is not connected";

export interface RobinhoodTransport {
  readonly kind: "agent" | "mcp" | "cli";
  readonly url: string | null;
}

export function robinhoodTransport(): RobinhoodTransport | null {
  const agent = process.env["ROBINHOOD_AGENT_URL"];
  if (agent) return { kind: "agent", url: agent };
  const mcp = process.env["ROBINHOOD_MCP_URL"];
  if (mcp) return { kind: "mcp", url: mcp };
  // A CLI binary cannot run inside the edge runtime; it only counts once a
  // worker exposes it through ROBINHOOD_AGENT_URL.
  return null;
}

async function storedCredentials(userId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("robinhood_credentials" as never)
    .select("account_label,can_trade")
    .eq("user_id", userId)
    .maybeSingle();
  return (data as { account_label: string; can_trade: boolean } | null) ?? null;
}

function refuse(): never {
  throw new Error(`${ROBINHOOD_NOT_CONNECTED}: no order was sent.`);
}

export const robinhoodAdapter: VenueAdapter = {
  id: "robinhood",

  async capability(userId: string): Promise<VenueCapability> {
    const transport = robinhoodTransport();
    const creds = transport ? await storedCredentials(userId) : null;
    return {
      venue: "robinhood",
      configured: transport !== null,
      connected: transport !== null && creds !== null,
      canTrade: false,
      paperAvailable: false,
      detail:
        transport === null
          ? "Not connected: no Robinhood CLI worker or MCP server is configured on this server. PAPER is unavailable too: there is no public Robinhood quote source."
          : creds === null
            ? "A Robinhood transport is configured, but you have not connected an account."
            : "Account stored. Order placement waits on the transport implementation.",
    };
  },

  // Each call below is where the worker / MCP request goes once configured.
  async quote() {
    throw new Error(`${ROBINHOOD_NOT_CONNECTED}: no quote source is configured.`);
  },
  async balance() {
    throw new Error(`${ROBINHOOD_NOT_CONNECTED}: balance unknown.`);
  },
  async placeOrder(_userId: string, _req: VenueOrderRequest) {
    return refuse();
  },
  async orderStatus() {
    return refuse();
  },
  async fills() {
    return refuse();
  },
};

/** Reconciliation hook: same slot as Kraken's, a no-op until connected. */
export async function reconcileRobinhood(userId: string): Promise<{ checked: number; detail: string }> {
  const cap = await robinhoodAdapter.capability(userId);
  return { checked: 0, detail: cap.connected ? "nothing placed at Robinhood yet" : "not connected" };
}
