import { createFileRoute, redirect } from "@tanstack/react-router";

/**
 * Hiring happens on /hire, from the TEMPs the signed-in wallet actually holds
 * (read from the contract). The old page that hired any token id by number is
 * gone; this route only forwards old links.
 */
export const Route = createFileRoute("/_authenticated/start")({
  beforeLoad: () => {
    throw redirect({ to: "/hire" });
  },
});
