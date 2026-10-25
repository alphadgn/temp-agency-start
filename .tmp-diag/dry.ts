import { reentryDryRun } from "@/lib/sizing-dry-run.server";
const r = await reentryDryRun("1779e591-4acf-4c22-afe2-e2deefb75d94");
console.log(r.strategyName, r.stakeUsd, r.stakeSource);
for (const x of r.rows) console.log(x.venue, x.symbol, x.price, x.ok ? `qty ${x.qty} @ ${x.limitPrice} cost ${x.costUsd} fee ${x.feeUsd}` : `REFUSED ${x.reason}`, "|", x.minimums, "|", x.rounding);
