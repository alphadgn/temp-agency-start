import { createFileRoute } from "@tanstack/react-router";
import { PlanVsResultView } from "@/components/PlanVsResultTable";
const rows = [
 {
  "id": "558f5538-a8ed-4700-b729-06bd6ee4b81e",
  "tempId": 25,
  "pair": "XBT/USDC",
  "mode": "live",
  "side": "long",
  "entry": 84715.75,
  "openedAt": "2026-10-21T18:29:03.693+00:00",
  "stop": 80479.953,
  "target": 87257.2225,
  "stopHitAt": "2026-10-23T23:10:00.000Z",
  "targetHitAt": null,
  "exitAt": "2026-10-23T23:10:57.902+00:00",
  "exitPrice": 80476.28,
  "verdict": "Stop hit, sold at the stop (recorded late by the app)",
  "followed": true,
  "reason": "recorded late: the app wrote this exit at 2026-10-24 18:59 UTC",
  "slippagePct": -0.004563869464480462,
  "candleMinutes": 1,
  "fills": 1
 },
 {
  "id": "077a5719-9430-490d-b51c-93d7392d0dc6",
  "tempId": 25,
  "pair": "SOL/USDC",
  "mode": "live",
  "side": "long",
  "entry": 108.69,
  "openedAt": "2026-10-21T18:07:03.806+00:00",
  "stop": 103.2555,
  "target": 111.9507,
  "stopHitAt": "2026-10-22T16:50:00.000Z",
  "targetHitAt": null,
  "exitAt": "2026-10-22T16:50:12.911+00:00",
  "exitPrice": 103.22,
  "verdict": "Stop hit, sold at the stop (recorded late by the app)",
  "followed": true,
  "reason": "recorded late: the app wrote this exit at 2026-10-24 18:59 UTC",
  "slippagePct": -0.034380735166648725,
  "candleMinutes": 1,
  "fills": 1
 },
 {
  "id": "0c831f69-89e1-4664-babe-f763a8b73aea",
  "tempId": 25,
  "pair": "ETH/USDC",
  "mode": "live",
  "side": "long",
  "entry": 2515.51,
  "openedAt": "2026-10-21T18:06:03.685+00:00",
  "stop": 2389.7819999999997,
  "target": 2590.9753000000005,
  "stopHitAt": "2026-10-22T15:12:00.000Z",
  "targetHitAt": null,
  "exitAt": "2026-10-22T15:12:23.336+00:00",
  "exitPrice": 2389.62,
  "verdict": "Stop hit, sold at the stop (recorded late by the app)",
  "followed": true,
  "reason": "recorded late: the app wrote this exit at 2026-10-24 18:59 UTC",
  "slippagePct": -0.006778861000702457,
  "candleMinutes": 1,
  "fills": 1
 }
]
;
export const Route = createFileRoute("/zz-plan-harness")({ component: () => <main className="p-3"><PlanVsResultView rows={rows as never} loading={false} error={null} /></main> });
