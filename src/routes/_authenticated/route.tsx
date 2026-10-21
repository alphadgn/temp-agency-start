import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import type { User } from "@supabase/supabase-js";

import { TradeWatch } from "@/components/TradeWatch";
import { supabase } from "@/integrations/supabase/client";
import { walletOfUser } from "@/domain/wallet-auth";
import { connectHref } from "@/lib/wallet-slots";

/**
 * The session the backend last confirmed, keyed by its access token. Every
 * tab tap used to ask the backend again before showing anything: slow on a
 * phone, and a dropped request sent a signed-in holder to the connect
 * dialog. A new token (refresh, sign-in, sign-out) is confirmed once more.
 * Server functions check the token themselves either way.
 */
let confirmed: { token: string; user: User } | null = null;

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const { data: s } = await supabase.auth.getSession();
    const token = s.session?.access_token ?? null;
    if (token && confirmed?.token === token) return { user: confirmed.user };
    const { data, error } = await supabase.auth.getUser();
    // The wallet is the only login: an old email session does not open the desk.
    // Signed out, the connect dialog opens and brings the holder back here.
    if (error || !data.user || !walletOfUser(data.user)) {
      confirmed = null;
      throw redirect({ href: connectHref(location.pathname + location.searchStr) });
    }
    if (token) confirmed = { token, user: data.user };
    return { user: data.user };
  },
  component: () => (
    <>
      <Outlet />
      <TradeWatch />
    </>
  ),
});
