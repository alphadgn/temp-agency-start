import { analystOrHigher, entryEligibility } from "@/domain/holder-policy";
import type { SavedSetupFacts, VenueKeyConnections, VenueKeyKnown } from "@/domain/trading-types";

/**
 * Whether a venue key is stored. Reads the credential row only (no secret
 * columns) and never calls Kraken, Robinhood or Kalshi.
 */

interface KeyRow {
  readonly data: { api_key?: string | null } | null;
  readonly error: { message: string } | null;
}

interface KeyDb {
  from(table: "kraken_credentials" | "robinhood_credentials" | "kalshi_credentials"): {
    select(columns: string): {
      eq(
        column: "user_id",
        value: string,
      ): {
        maybeSingle(): Promise<KeyRow>;
      };
    };
  };
}

function connectedFrom(row: KeyRow, keyColumn: boolean): boolean | null {
  if (row.error) return null;
  if (!row.data) return false;
  if (!keyColumn) return true;
  return typeof row.data.api_key === "string" && row.data.api_key.length > 0;
}

export async function readVenueKeyConnections(
  userId: string,
  db?: KeyDb,
): Promise<{ keys: VenueKeyConnections; known: VenueKeyKnown }> {
  const database =
    db ??
    ((await import("@/integrations/supabase/client.server")).supabaseAdmin as unknown as KeyDb);
  const [kraken, robinhood, kalshi] = await Promise.all([
    database
      .from("kraken_credentials")
      .select("user_id, api_key")
      .eq("user_id", userId)
      .maybeSingle(),
    database
      .from("robinhood_credentials")
      .select("user_id, api_key")
      .eq("user_id", userId)
      .maybeSingle(),
    database.from("kalshi_credentials").select("user_id").eq("user_id", userId).maybeSingle(),
  ]);
  const krakenConnected = connectedFrom(kraken, true);
  const robinhoodConnected = connectedFrom(robinhood, true);
  const kalshiConnected = connectedFrom(kalshi, false);
  return {
    keys: {
      kraken: krakenConnected === true,
      robinhood: robinhoodConnected === true,
      kalshi: kalshiConnected === true,
    },
    known: {
      kraken: krakenConnected !== null,
      robinhood: robinhoodConnected !== null,
      kalshi: kalshiConnected !== null,
    },
  };
}

export async function loadTradingFacts(
  userId: string,
): Promise<SavedSetupFacts & { paperReason: string | null }> {
  const { holderTradeFacts } = await import("@/lib/holder-policy.server");
  const [connections, trade] = await Promise.all([
    readVenueKeyConnections(userId),
    holderTradeFacts(userId),
  ]);
  return {
    keys: connections.keys,
    keysKnown: connections.known,
    level: {
      held: trade.readError ? null : trade.held,
      analystOrHigher: trade.ranks.some((rank) => analystOrHigher(rank)),
      liveUnlocked: trade.liveUnlock || trade.override,
    },
    levelKnown: !trade.readError && trade.held !== null,
    paperReason: trade.readError
      ? "Holder eligibility could not be read."
      : entryEligibility({
          held: trade.held,
          ranks: trade.ranks,
          mode: "paper",
          liveUnlock: trade.liveUnlock,
          approved: trade.approved,
          override: trade.override,
        }),
  };
}
