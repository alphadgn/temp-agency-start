import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { TradeWatch } from "@/components/TradeWatch";
import { supabase } from "@/integrations/supabase/client";
import { walletOfUser } from "@/domain/wallet-auth";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    const { data, error } = await supabase.auth.getUser();
    // The wallet is the only login: an old email session does not open the desk.
    if (error || !data.user || !walletOfUser(data.user)) throw redirect({ to: "/auth" });
    return { user: data.user };
  },
  component: () => (
    <>
      <Outlet />
      <TradeWatch />
    </>
  ),
});
