import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { WalletFlowPage } from "@/components/WalletFlowPage";

export const Route = createFileRoute("/signup")({
  head: () => ({
    meta: [
      { title: "Create your account · TEMP Agency" },
      { name: "description", content: "Create a TEMP Agency account with your wallet. No password: the wallet is your login." },
      { property: "og:title", content: "Create your account · TEMP Agency" },
      { property: "og:description", content: "Create a TEMP Agency account with your wallet. The wallet is your login." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SignUp,
});

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function SignUp() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <WalletFlowPage
      intent="signup"
      next="/dashboard"
      title="Create your account"
      lead="Your wallet is your only login: there is no password. Connect it, sign one message, and the account is created with the wallet linked to it. Then you land on My Desk."
      profile={() => {
        const e = email.trim();
        if (e && !EMAIL.test(e)) {
          setProblem("That email address does not look right. Leave it empty or fix it.");
          return null;
        }
        setProblem(null);
        return { displayName: name.trim() || undefined, email: e || undefined };
      }}
    >
      <label className="block font-mono text-xs">
        Display name (optional)
        <input
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          className="mt-1 block w-full border-2 border-line bg-paper px-2 py-1.5 text-base"
        />
      </label>
      <label className="mt-3 block font-mono text-xs">
        Notification email (optional)
        <input
          type="email"
          value={email}
          maxLength={254}
          onChange={(e) => setEmail(e.target.value)}
          className="mt-1 block w-full border-2 border-line bg-paper px-2 py-1.5 text-base"
        />
        <span className="mt-1 block text-fg-muted">
          Used only for approval links and notices. It is not a login and stays unconfirmed until confirmed.
        </span>
      </label>
      {problem && (
        <p className="mt-2 font-mono text-xs" style={{ color: "var(--color-tie)" }}>{problem}</p>
      )}
    </WalletFlowPage>
  );
}
