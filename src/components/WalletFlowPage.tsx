import { Link } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";

import { walletOfUser } from "@/domain/wallet-auth";
import { useAuth } from "@/lib/auth";
import { requestWalletDialog, setWalletFlow, useWalletFlow, type SignupProfile, type WalletIntent } from "@/lib/wallet-slots";

const STATUS_TEXT = {
  idle: null,
  connecting: "Connecting to your wallet. Approve the connection in the wallet.",
  signing: "Waiting for your signature. The message moves no funds and approves no token.",
  verifying: "Checking the signature with the server.",
  signed_in: "Signed in. Taking you on.",
  error: null,
} as const;

/** The shared body of /signin and /signup: one wallet flow, clear states. */
export function WalletFlowPage(props: {
  intent: WalletIntent;
  next: string;
  title: string;
  lead: string;
  children?: ReactNode;
  profile?: () => SignupProfile | null;
}) {
  const flow = useWalletFlow();
  const { user, ready } = useAuth();
  const [started, setStarted] = useState(false);
  const signedIn = ready && walletOfUser(user) !== null;

  useEffect(() => () => setWalletFlow({ status: "idle", code: null, message: null }), []);
  useEffect(() => {
    if (signedIn && started) window.location.assign(props.next);
  }, [signedIn, started, props.next]);

  const go = () => {
    const profile = props.profile?.() ?? null;
    if (props.profile && profile === null) return;
    setStarted(true);
    requestWalletDialog(props.next, { intent: props.intent, profile: profile ?? undefined });
  };

  const busy = flow.status === "connecting" || flow.status === "signing" || flow.status === "verifying";

  return (
    <main className="mx-auto max-w-xl px-4 py-12">
      <h1 className="text-[clamp(1.5rem,7vw,1.875rem)]">{props.title}</h1>
      <p className="mt-3 text-sm text-fg-muted">{props.lead}</p>

      {signedIn && !started ? (
        <div className="mt-8 border-2 border-line bg-bg-raised p-5 font-mono text-sm">
          You are already signed in.{" "}
          <a href={props.next} className="underline decoration-2 underline-offset-2">
            Go to My Desk
          </a>
        </div>
      ) : (
        <div className="mt-8 border-2 border-line bg-bg-raised p-5">
          {props.children}
          <button
            type="button"
            onClick={go}
            disabled={busy}
            className="stencil mt-4 border-2 border-line bg-lime px-4 py-2 hard-sm disabled:opacity-50"
          >
            {props.intent === "signup" ? "Connect wallet and create account" : "Connect wallet and sign in"}
          </button>

          <div role="status" aria-live="polite" className="mt-4 font-mono text-xs">
            {STATUS_TEXT[flow.status]}
            {flow.status === "error" && (
              <div style={{ color: "var(--color-tie)" }}>
                {flow.code === "rejected"
                  ? "You cancelled in the wallet. Nothing was signed and nothing changed."
                  : flow.code === "wrong_network"
                    ? `Wrong network: ${flow.message ?? "switch the wallet to a supported network and try again."}`
                    : flow.message}
                {flow.code === "not_linked" && (
                  <div className="mt-2">
                    <Link to="/signup" className="underline decoration-2 underline-offset-2">
                      Create an account with this wallet
                    </Link>
                  </div>
                )}
                {flow.code === "already_linked" && (
                  <div className="mt-2">
                    <Link to="/signin" search={{ next: props.next }} className="underline decoration-2 underline-offset-2">
                      Sign in instead
                    </Link>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <p className="mt-6 font-mono text-xs text-fg-muted">
        {props.intent === "signup" ? (
          <>Already have an account? <Link to="/signin" className="underline">Sign in</Link></>
        ) : (
          <>No account yet? <Link to="/signup" className="underline">Create one</Link></>
        )}
      </p>
    </main>
  );
}
