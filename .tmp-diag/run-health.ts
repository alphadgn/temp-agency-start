import { runCategoryHealth, latestHealth } from "@/lib/category-health.server";
const r = await runCategoryHealth(Date.now());
console.log(JSON.stringify(r));
const l = await latestHealth(null, null);
for (const row of l.rows) console.log(row.category, "|", row.strategyName, "|", row.status, "|", row.reasons.join("; "));
