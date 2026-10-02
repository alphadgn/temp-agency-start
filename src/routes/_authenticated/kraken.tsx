import { createFileRoute, redirect } from "@tanstack/react-router";

/** Merged into the Live trading tab; this route only forwards old links. */
export const Route = createFileRoute("/_authenticated/kraken")({
  beforeLoad: () => {
    throw redirect({ to: "/live-trading" });
  },
});
