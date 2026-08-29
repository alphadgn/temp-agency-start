import { adjudicate, parseIntent } from "../domain/supervisor";
const base = { desk: "copilot" as const, rank: "junior_trader" as const,
  mandate: { drawdownCeilingUsd: 500, turnoverCeilingUsd: 5000 },
  drawdownUsd: 0, turnoverUsd: 0, edgeFloorPoints: 6, holdingShares: 10, marketOpen: true };
const cases = [
  ["price out of band", { kind: "buy", tempId: 11, marketId: "m", outcome: "yes", priceCents: 150, shares: 10, modelCents: 60, venueCents: 150, rationale: "x" }],
  ["oversell", { kind: "sell", tempId: 11, marketId: "m", outcome: "yes", priceCents: 50, shares: 999, modelCents: 60, venueCents: 50, rationale: "x" }],
  ["edge under floor", { kind: "buy", tempId: 11, marketId: "m", outcome: "yes", priceCents: 60, shares: 10, modelCents: 61, venueCents: 60, rationale: "x" }],
];
for (const [name, raw] of cases as [string, unknown][]) {
  const p = parseIntent(raw);
  if (!p.ok) { console.log(name, "-> malformed:", p.error); continue; }
  const v = adjudicate(p.intent, base as never, 1_700_000_000_000);
  console.log(name, "->", v.kind, "|", v.kind === "refused" ? (v as {reason:string}).reason : (v as {note:string}).note);
}
