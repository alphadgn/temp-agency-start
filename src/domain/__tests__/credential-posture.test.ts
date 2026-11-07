import { describe, expect, it } from "vitest";

import { credentialPosture } from "@/domain/credential-posture";

describe("credential posture", () => {
  it("keeps entered, verified and live as three different facts", () => {
    const storedOnly = credentialPosture({
      venue: "robinhood",
      entered: true,
      verifiedAtSave: true,
      liveEnabled: false,
      tradePermissionConfirmed: false,
      operatorTransport: null,
    });
    expect(storedOnly.entered).toBe(true);
    expect(storedOnly.verified).toBe(true);
    expect(storedOnly.liveEnabled).toBe(false);
    expect(storedOnly.lines.join("\n")).toMatch(/Live trading: off/);
    expect(storedOnly.lines.join("\n")).toMatch(/not confirmed/);
  });

  it("does not treat a missing key as verified or live", () => {
    const none = credentialPosture({
      venue: "kalshi",
      entered: false,
      verifiedAtSave: false,
      liveEnabled: true,
      tradePermissionConfirmed: false,
      operatorTransport: null,
    });
    expect(none.verified).toBe(false);
    expect(none.liveEnabled).toBe(true);
    expect(none.lines.join("\n")).toMatch(/Entered: no key/);
    expect(none.lines.join("\n")).toMatch(/Live orders: not enabled/);
  });

  it("does not treat an operator MCP relay as the holder's key", () => {
    const relay = credentialPosture({
      venue: "robinhood",
      entered: false,
      verifiedAtSave: false,
      liveEnabled: false,
      tradePermissionConfirmed: false,
      operatorTransport: "mcp",
    });
    expect(relay.entered).toBe(false);
    expect(relay.lines.join("\n")).toMatch(/not your API key/);
  });
});
