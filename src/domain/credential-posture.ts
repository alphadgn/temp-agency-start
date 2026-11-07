/**
 * Three separate facts about a venue key. None of them is inferred from
 * another, and none of them is inferred from a chat connector or an operator
 * transport. Pure.
 *
 * entered    a credential row exists for this user
 * verified   that row was accepted by the venue when it was saved
 *            (this screen does not call the venue again)
 * liveEnabled this user's account has live trading on
 *
 * A stored Robinhood `can_trade` flag is not a venue confirmation: Robinhood
 * does not offer a read-only permission check, so trade permission stays
 * unconfirmed until an order is accepted or refused.
 */

export type VenuePostureId = "robinhood" | "kalshi";

export interface CredentialFacts {
  readonly venue: VenuePostureId;
  /** A row exists for this user. */
  readonly entered: boolean;
  /** The save path checked the key before storing it. False when no row exists. */
  readonly verifiedAtSave: boolean;
  /** profiles.live_enabled for this user. */
  readonly liveEnabled: boolean;
  /**
   * The venue confirmed this key may place orders. Robinhood cannot say so
   * on a read, so this stays false. Kalshi keys are full-access, but this
   * app has no Kalshi order call, so it stays false too.
   */
  readonly tradePermissionConfirmed: boolean;
  /** Operator worker or MCP on the deployment. Not the holder's key. */
  readonly operatorTransport: "worker" | "mcp" | null;
}

export interface CredentialPosture {
  readonly venue: VenuePostureId;
  readonly entered: boolean;
  readonly verified: boolean;
  readonly liveEnabled: boolean;
  readonly tradePermissionConfirmed: boolean;
  readonly lines: readonly string[];
}

export function credentialPosture(f: CredentialFacts): CredentialPosture {
  const lines: string[] = [];
  lines.push(
    f.entered
      ? "Entered: a key is stored for this account."
      : "Entered: no key is stored for this account.",
  );
  if (!f.entered) {
    lines.push("Verified: not verified. Nothing has been checked with the venue.");
  } else if (f.verifiedAtSave) {
    lines.push(
      "Verified: checked with a read-only call when the key was saved. This screen does not call the venue again.",
    );
  } else {
    lines.push("Verified: a row is stored, but this app has no record that the venue accepted it.");
  }
  lines.push(
    f.liveEnabled
      ? "Live trading: on for this account. A stored key does not by itself place orders."
      : "Live trading: off for this account. A stored key does not turn it on.",
  );
  if (f.venue === "robinhood") {
    lines.push(
      f.tradePermissionConfirmed
        ? "Trade permission: Robinhood confirmed this key may place orders."
        : "Trade permission: not confirmed. Robinhood does not report it on a read; the first order is where Robinhood accepts or refuses it.",
    );
  } else {
    lines.push(
      "Live orders: not enabled. Kalshi event-contract orders are not built, and Kalshi perps orders stay blocked. A stored key is not live trading.",
    );
  }
  if (f.operatorTransport) {
    lines.push(
      f.operatorTransport === "mcp"
        ? "Operator transport: an MCP relay is configured for this deployment. That is not your API key."
        : "Operator transport: a worker relay is configured for this deployment. That is not your API key.",
    );
  }
  return {
    venue: f.venue,
    entered: f.entered,
    verified: f.entered && f.verifiedAtSave,
    liveEnabled: f.liveEnabled,
    tradePermissionConfirmed: f.tradePermissionConfirmed,
    lines,
  };
}
