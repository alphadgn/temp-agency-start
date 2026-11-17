import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/holder-count.server", () => ({
  holderTempCount: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: () => ({}) },
}));

import { holderTempCount } from "@/lib/holder-count.server";
import { requireHolder } from "@/lib/holder-policy.server";

const count = vi.mocked(holderTempCount);

describe("requireHolder", () => {
  beforeEach(() => {
    count.mockReset();
  });

  it("blocks a wallet with 0 TEMP", async () => {
    count.mockResolvedValue({ held: 0, source: "chain", readAt: null, unreadable: false });
    await expect(requireHolder("wallet-none")).rejects.toThrow(/at least one TEMP/);
  });

  it("allows a wallet with at least one TEMP", async () => {
    count.mockResolvedValue({ held: 2, source: "Alchemy", readAt: null, unreadable: false });
    await expect(requireHolder("wallet-two")).resolves.toMatchObject({ held: 2 });
  });

  it("does not treat an unread count as zero", async () => {
    count.mockResolvedValue({ held: null, source: "unavailable", readAt: null, unreadable: true });
    await expect(requireHolder("wallet-unknown")).rejects.toThrow(/Holdings unknown/);
  });
});

describe("holder server functions", () => {
  it("require a holder on every authenticated function except the status check", () => {
    const dir = resolve("src/lib");
    const files = readdirSync(dir).filter((name) => name.endsWith(".functions.ts"));
    const gated = files.filter((name) => readFileSync(resolve(dir, name), "utf8").includes("requireSupabaseAuth"));
    expect(gated.length).toBeGreaterThan(10);
    for (const name of gated) {
      const source = readFileSync(resolve(dir, name), "utf8");
      if (name === "holder-gate.functions.ts") {
        expect(source).not.toContain("requireHolderAuth");
        expect(source).toContain("holderAccessStatus");
        continue;
      }
      expect(source, name).toContain("requireHolderAuth");
      expect(source, name).not.toContain(".middleware([requireSupabaseAuth])");
    }
  });
});
