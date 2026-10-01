import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { WalletConnect } from "@/components/WalletConnect";
import { useAuth } from "@/lib/auth";
import { SIGN_IN_STATEMENT, walletOfUser } from "@/domain/wallet-auth";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Connect wallet: TEMP Agency" },
      {
        name: "description",
        content:
          "Connect your wallet to open your TEMP Agency desk. Your TEMPs are read live from the contract.",
      },
      { property: "og:title", content: "Connect wallet: TEMP Agency" },
      {
        property: "og:description",
        content: "Connect your wallet and put your TEMPs to work.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  validateSearch: (s: Record<string, unknown>): { next?: string | undefined } => ({
    next:
      typeof s["next"] === "string" && s["next"].startsWith("/") && !s["next"].startsWith("//")
        ? s["next"]
        : undefined,
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const { next } = Route.useSearch();
  const { user, ready } = useAuth();
  const signedIn = ready && !!walletOfUser(user);

  useEffect(() => {
    if (!signedIn) return;
    if (next) window.location.assign(next);
    else void navigate({ to: "/hire" });
  }, [signedIn, next, navigate]);

  return (
    <main className="mx-auto max-w-lg px-4 py-12">
      <h1 className="font-display text-3xl font-extrabold uppercase tracking-tight">
        Connect your wallet
      </h1>
      <p className="mt-2 text-sm text-ink-muted">
        Your wallet is your login. There is no password and no email.
      </p>

      <ol className="panel mt-6 space-y-3 p-4 font-mono text-xs">
        <li>
          <span className="stencil">1. Connect.</span> Pick your wallet: browser extension, mobile
          app or WalletConnect QR.
        </li>
        <li>
          <span className="stencil">2. Verify.</span> Sign the message your wallet shows you.{" "}
          {SIGN_IN_STATEMENT}
        </li>
        <li>
          <span className="stencil">3. Work.</span> The TEMPs in that wallet are read from the
          contract and are ready to hire out.
        </li>
      </ol>

      <div className="mt-6">
        <WalletConnect />
      </div>

      <p className="mt-6 font-mono text-[10px] text-ink-faint">
        TEMP Agency never asks for a seed phrase, a private key, or a token approval. If anything
        ever does, it is not us.
      </p>
    </main>
  );
}
