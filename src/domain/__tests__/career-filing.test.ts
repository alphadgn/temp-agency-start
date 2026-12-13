import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { chiefAmendmentProblem, chiefPassFiling, improvementRoute, museCopyDecision } from "../career-filing";

describe("chief pass filing", () => {
  it("files a paper setup and does not wait for a holder", () => {
    const filing = chiefPassFiling({ findingKey: "top20:BTC", title: "BTC dip", rationale: "Public marks only.", payload: { pair: "BTC" } });
    expect(filing.status).toBe("filed");
    expect(filing.holderApprovalRequired).toBe(false);
    expect(filing.file).toMatchObject({ armed: false, mode: "paper", paperOnly: true, books: ["paper", "live"], offerLive: true });
    expect(improvementRoute("senior_technical_analyst_1")).toBe("advisor");
    expect(improvementRoute("senior_technical_advisor")).toBe("chief");
    expect(filing.museCopy.status).toBe("muse_review");
  });

  it("deletes an empty Muse copy and refuses an armed amendment", () => {
    expect(museCopyDecision("  ")).toEqual({ action: "delete_copy" });
    expect(museCopyDecision("Tighten the stop")).toEqual({ action: "propose_amendment", note: "Tighten the stop" });
    expect(chiefAmendmentProblem({ armed: true, mode: "paper", paperOnly: true, note: "note" })).toMatch(/cannot be armed/);
    expect(chiefAmendmentProblem({ armed: false, mode: "live", paperOnly: true, note: "note" })).toMatch(/stays paper/);
    expect(chiefAmendmentProblem({ armed: false, mode: "paper", paperOnly: true, note: "Keep the stop." })).toBeNull();
  });

  it("keeps the file table service-role only and paper", () => {
    const sql = readFileSync(new URL("../../../drizzle/migrations/0059_career_strategy_files.sql", import.meta.url), "utf8");
    const journal = readFileSync(new URL("../../../drizzle/migrations/meta/_journal.json", import.meta.url), "utf8");
    expect(sql).toContain("CREATE TABLE public.think_tank_strategy_files");
    expect(sql).toContain("CHECK (armed = false)");
    expect(sql).toContain("CHECK (mode = 'paper')");
    expect(sql).toContain("'filed'");
    expect(sql).toContain("'muse_review'");
    expect(sql).toContain("GRANT ALL ON public.think_tank_strategy_files TO service_role");
    expect(sql).toContain("REVOKE ALL ON public.think_tank_strategy_files FROM PUBLIC, anon, authenticated");
    expect(sql).toContain("think_tank_strategy_files_server_only");
    expect(journal).toContain("0059_career_strategy_files");
  });
});
