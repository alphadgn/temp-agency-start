import { buildBoard } from "@/lib/board.server";
const now = Date.now();
const b = await buildBoard(now);
console.log("priceable", b.priceable.length, "refused", b.unpriceable.length, "codes", JSON.stringify(b.refusalCounts));
const bad = b.priceable.filter((m) => m.question.expiryMs <= now);
console.log("expired on board:", bad.length);
// Same read, as if it were Nov 1: everything ending in October must be gone.
const nov = Date.parse("2026-11-01T05:00:00Z");
const b2 = await buildBoard(nov);
console.log("as of Nov 1: priceable", b2.priceable.length, "with October wording:", b2.priceable.filter((m) => /october/i.test(m.question.text)).length, "refused with October wording:", b2.unpriceable.filter((m) => /october/i.test(m.question)).length);
console.log(b2.unpriceable.filter((m) => /october/i.test(m.question)).map((m) => `${m.question} | ${m.code} | ${m.reason}`));
