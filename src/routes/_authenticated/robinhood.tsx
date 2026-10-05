import { createFileRoute, redirect } from "@tanstack/react-router";

/** Merged into Live Trading Settings; this route only forwards old links. */
export const Route = createFileRoute("/_authenticated/robinhood")({
  beforeLoad: () => {
    throw redirect({ to: "/live-trading", hash: "robinhood" });
  },
});
