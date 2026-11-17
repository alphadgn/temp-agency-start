import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import type { User } from "@supabase/supabase-js";

import { TradeWatch } from "@/components/TradeWatch";
import { holderPageDecision } from "@/domain/holder-access";
import { walletOfUser } from "@/domain/wallet-auth";
import { supabase } from "@/integrations/supabase/client";
import { holderPageAccess } from "@/lib/holder-gate.functions";
import { connectHref } from "@/lib/wallet-slots";

/**
 * The session the backend last confirmed, keyed by its access token. Every
 * tab tap used to ask the backend again before showing anything: slow on a
 * phone, and a dropped request sent a signed-in holder to the connect
 * dialog. A new token (refresh, sign-in, sign-out) is confirmed once more.
 * Server functions check the token and the TEMP holding themselves either way.
 * A confirmed token is only cached after the holding check allows the page.
 */
let confirmed: { token: string; user: User } | null = null;

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const nextPath = location.pathname + location.searchStr;
    const { data: s } = await supabase.auth.getSession();
    const token = s.session?.access_token ?? null;
    if (token && confirmed?.token === token) return { user: confirmed.user };
    const { data, error } = await supabase.auth.getUser();
    // The wallet is the only login: an old email session does not open the desk.
    if (error || !data.user || !walletOfUser(data.user)) {
      confirmed = null;
      throw redirect({ href: connectHref(nextPath) });
    }
    let status: "allowed" | "none" | "unknown" | null = null;
    try {
      status = (await holderPageAccess()).status;
    } catch {
      status = null;
    }
    const decision = holderPageDecision({ authError: false, user: data.user, status });
    if (decision.kind === "home") {
      confirmed = null;
      throw redirect({ href: decision.href });
    }
    if (decision.kind !== "allow") {
      confirmed = null;
      throw redirect({ href: connectHref(nextPath) });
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
