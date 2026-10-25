import { kalshiRules } from "@/lib/venue-rules.server";
for (const r of await kalshiRules()) console.log(r.symbol, "|", r.category, "|", r.feeMultiplier, r.priceTick, r.available ? "" : r.reason);
