import { createFileRoute, redirect } from "@tanstack/react-router";

/** Proposals moved to the bottom of My Desk; this route only forwards old links. */
export const Route = createFileRoute("/_authenticated/proposals")({
  beforeLoad: () => {
    throw redirect({ to: "/dashboard", hash: "proposals" });
  },
});
