import { createFileRoute, redirect } from "@tanstack/react-router";

import { connectHref, safeNext } from "@/lib/wallet-slots";

/**
 * There is no sign-in page: the wallet is the login, and the connect dialog
 * opens over the front page. This path only survives so old links still land.
 */
export const Route = createFileRoute("/auth")({
  ssr: false,
  beforeLoad: ({ location }) => {
    const next = safeNext(new URLSearchParams(location.searchStr).get("next"));
    throw redirect({ href: connectHref(next) });
  },
});
