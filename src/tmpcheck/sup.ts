import { adjudicate, parseIntent, type SupervisorContext } from "../domain/supervisor";
const ctx: SupervisorContext = { tempId: 11, rank: "trader", desk: "copilot", edgeFloorPoints: 6,
  mandate: { drawdownBps: 500, turnoverTurns: 3 }, usedDrawdownBps: 0, usedTurnoverTurns: 0,
  bookSizeUsd: 25000, holdings: { "q1:yes": 10 }, marketSettled: false, marketExpiryMs: 2_000_000_000_000 };
const base = { tempId: 11, market: "BTC above $80,000 on Friday", questionId: "q1", outcome: "yes" as const, rationale: "test" };
const cases: [string, unknown][] = [
  ["price out of band", { ...base, kind: "buy", limitCents: 150, shares: 10, edgePoints: 20 }],
  ["sell larger than holding", { ...base, kind: "sell", limitCents: 50, shares: 999, edgePoints: 20 }],
  ["edge under floor", { ...base, kind: "buy", limitCents: 60, shares: 10, edgePoints: 1 }],
  ["schema junk", { kind: "withdraw", tempId: 11 }],
];
for (const [name, raw] of cases) {
  const p = parseIntent(raw);
  if (!p.ok) { console.log(name, "-> parse refused:", p.reason); continue; }
  const v = adjudicate(p.intent, ctx, 1_700_000_000_000);
  console.log(name, "->", v.kind, "|", "reason" in v ? v.reason : v.note);
}
