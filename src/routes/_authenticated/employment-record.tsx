import { createFileRoute, redirect } from "@tanstack/react-router";

/** Merged into the Employment Record page at /performance; keeps search and hash. */
export const Route = createFileRoute("/_authenticated/employment-record")({
  beforeLoad: ({ location }) => {
    throw redirect({
      to: "/performance",
      search: location.search as never,
      hash: location.hash || "employment-record",
      replace: true,
    });
  },
});
