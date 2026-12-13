import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { rejectLinkStatus } from "@/domain/decision-link";

describe("emailed reject link", () => {
  it("waits for a click while the proposal is pending", () => {
    expect(rejectLinkStatus({ state: "pending" })).toBe("awaiting_click");
  });

  it("offers no click once the proposal is decided or unknown", () => {
    expect(rejectLinkStatus({ state: "rejected" })).toBe("already_decided");
    expect(rejectLinkStatus({ state: "placed" })).toBe("already_decided");
    expect(rejectLinkStatus(null)).toBe("unknown_token");
  });

  it("never rejects from the page loader", () => {
    const source = readFileSync("src/routes/reject/$token.tsx", "utf8");
    const loader = /loader:[^\n]*/.exec(source)?.[0] ?? "";
    expect(loader).toContain("reviewRejection");
    expect(loader).not.toContain("rejectProposal");
  });
});
