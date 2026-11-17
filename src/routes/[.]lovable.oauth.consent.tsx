import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { walletOfUser } from "@/domain/wallet-auth";
import { supabase } from "@/integrations/supabase/client";
import { connectHref } from "@/lib/wallet-slots";

type OAuthResult = { data: any; error: { message: string } | null };
type OAuthApi = {
  getAuthorizationDetails: (id: string) => Promise<OAuthResult>;
  approveAuthorization: (id: string) => Promise<OAuthResult>;
  denyAuthorization: (id: string) => Promise<OAuthResult>;
};
const oauth = () => (supabase.auth as unknown as { oauth: OAuthApi }).oauth;

export const Route = createFileRoute("/.lovable/oauth/consent")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Connect an assistant: TEMP Agency" },
      { name: "description", content: "Approve or deny an assistant reading your TEMP Agency record." },
      { property: "og:title", content: "Connect an assistant: TEMP Agency" },
      { property: "og:description", content: "Approve or deny an assistant reading your record." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  validateSearch: (s: Record<string, unknown>) => ({
    authorization_id: typeof s["authorization_id"] === "string" ? s["authorization_id"] : "",
  }),
  beforeLoad: async ({ search, location }) => {
    if (!search.authorization_id) throw new Error("Missing authorization_id");
    const { data, error } = await supabase.auth.getUser();
    const next = location.pathname + location.searchStr;
    if (error || !data.user || !walletOfUser(data.user)) throw redirect({ href: connectHref(next) });
  },
  loader: async ({ location }) => {
    const id = new URLSearchParams(location.search).get("authorization_id")!;
    const { data, error } = await oauth().getAuthorizationDetails(id);
    if (error) throw new Error(error.message);
    const immediate = data?.redirect_url ?? data?.redirect_to;
    if (immediate && !data?.client) throw redirect({ href: immediate });
    return data;
  },
  component: Consent,
  errorComponent: ({ error }) => (
    <main className="mx-auto max-w-lg px-4 py-12">
      <p className="panel p-4 font-mono text-sm">
        Could not load this authorization request: {String((error as Error)?.message ?? error)}
      </p>
    </main>
  ),
});

function Consent() {
  const details = Route.useLoaderData();
  const { authorization_id } = Route.useSearch();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = details?.client?.name ?? "An assistant";

  async function decide(approve: boolean) {
    setBusy(true);
    const { data, error } = approve
      ? await oauth().approveAuthorization(authorization_id)
      : await oauth().denyAuthorization(authorization_id);
    if (error) {
      setBusy(false);
      setError(error.message);
      return;
    }
    const target = data?.redirect_url ?? data?.redirect_to;
    if (!target) {
      setBusy(false);
      setError("No redirect came back from the sign-in server.");
      return;
    }
    window.location.href = target;
  }

  return (
    <main className="mx-auto max-w-lg px-4 py-12">
      <section className="panel p-6">
        <h1 className="font-display text-2xl font-extrabold uppercase">Connect {name}</h1>
        <p className="mt-3 text-sm">
          {name} will be able to read your trading state, proposals, strategies and employment
          record. It cannot place, approve or cancel orders.
        </p>
        {error && (
          <p className="mt-3 border-2 border-tie p-2 font-mono text-xs" role="alert">
            {error}
          </p>
        )}
        <div className="mt-5 flex gap-3">
          <button
            disabled={busy}
            onClick={() => void decide(true)}
            className="stencil border-2 border-line bg-lime px-4 py-2 hard-sm disabled:opacity-40"
          >
            Approve
          </button>
          <button
            disabled={busy}
            onClick={() => void decide(false)}
            className="stencil border-2 border-line bg-paper px-4 py-2 hard-sm disabled:opacity-40"
          >
            Deny
          </button>
        </div>
      </section>
    </main>
  );
}
