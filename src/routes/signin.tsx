import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { WalletFlowPage } from "@/components/WalletFlowPage";
import { landingAfterSignIn } from "@/lib/wallet-slots";

export const Route = createFileRoute("/signin")({
  validateSearch: (s: Record<string, unknown>) => z.object({ next: z.string().optional() }).parse({ next: typeof s["next"] === "string" ? s["next"] : undefined }),
  head: () => ({
    meta: [
      { title: "Sign in with your wallet · TEMP Agency" },
      { name: "description", content: "Sign in to TEMP Agency by signing a one-time message with your wallet. No password." },
      { property: "og:title", content: "Sign in with your wallet · TEMP Agency" },
      { property: "og:description", content: "Sign in to TEMP Agency by signing a one-time message with your wallet." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SignIn,
});

function SignIn() {
  const { next } = Route.useSearch();
  return (
    <WalletFlowPage
      intent="signin"
      next={landingAfterSignIn(next)}
      title="Sign in"
      lead="Connect the wallet linked to your account and sign a one-time message. The signature proves you control the address. It moves no funds, approves no token and places no order. Your saved Agency Settings come back with you."
    />
  );
}
