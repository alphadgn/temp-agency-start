import { createFileRoute, redirect } from "@tanstack/react-router";

/**
 * Daily risk review & updates was removed 2026-12-13. Old links and notices
 * land on NFA trade signal data, where the market reviews now live.
 */
export const Route = createFileRoute("/_authenticated/risk-review")({
  beforeLoad: ({ location }) => {
    throw redirect({
      to: "/strategy/signals",
      ...(location.hash === "market-conditions" ? { hash: location.hash } : {}),
      replace: true,
    });
  },
});
