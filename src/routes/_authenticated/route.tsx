import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { TradeWatch } from "@/components/TradeWatch";
import { supabase } from "@/integrations/supabase/client";
import { walletOfUser } from "@/domain/wallet-auth";
import { connectHref } from "@/lib/wallet-slots";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const { data, error } = await supabase.auth.getUser();
    // The wallet is the only login: an old email session does not open the desk.
    // Signed out, the connect dialog opens and brings the holder back here.
    if (error || !data.user || !walletOfUser(data.user)) {
      throw redirect({ href: connectHref(location.pathname + location.searchStr) });
    }
    return { user: data.user };
  },
  component: () => (
    <>
      <Outlet />
      <TradeWatch />
    </>
  ),
});
