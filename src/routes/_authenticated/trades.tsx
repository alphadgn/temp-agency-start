import { createFileRoute, redirect } from "@tanstack/react-router";

/** Merged into the Employment Record page at /performance; keeps search. */
export const Route = createFileRoute("/_authenticated/trades")({
  beforeLoad: ({ location }) => {
    throw redirect({
      to: "/performance",
      search: location.search as never,
      hash: "every-trade",
      replace: true,
    });
  },
});
