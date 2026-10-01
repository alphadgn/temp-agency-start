import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in: TEMP Agency" },
      {
        name: "description",
        content:
          "Sign in to TEMP Agency to open your desk, read the live Polymarket board and keep your own employment record.",
      },
      { property: "og:title", content: "Sign in: TEMP Agency" },
      {
        property: "og:description",
        content: "Open your desk and keep your own employment record.",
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

type Tab = "in" | "up";

function AuthPage() {
  const navigate = useNavigate();
  const { next } = Route.useSearch();
  const go = () => {
    if (next) window.location.assign(next);
    else void navigate({ to: "/dashboard" });
  };
  const { user, ready } = useAuth();
  const [tab, setTab] = useState<Tab>("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (ready && user) go();
  }, [ready, user, navigate]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (tab === "in") {
        const { error: err } = await supabase.auth.signInWithPassword({ email, password });
        if (err) throw err;
        go();
      } else {
        const { data, error: err } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: `${window.location.origin}${next ?? "/dashboard"}` },
        });
        if (err) throw err;
        if (data.session) {
          go();
        } else {
          setMessage(
            "Account created. Confirm the address from the email we just sent, then sign in.",
          );
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-lg px-4 py-12">
      <h1 className="font-display text-3xl font-extrabold uppercase tracking-tight">
        Agency sign-in
      </h1>
      <p className="mt-2 text-sm text-ink-muted">
        Your account holds your employment record and the address trade approvals are sent to.
      </p>
      <p className="mt-1 text-sm text-ink-muted">
        After you sign in, connect the wallet that holds your TEMPs.
      </p>

      <div className="mt-6 panel">
        <div className="flex border-b-2 border-line">
          {(
            [
              ["in", "Sign in"],
              ["up", "Create account"],
            ] as const
          ).map(([key, label], i) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setError(null);
                setMessage(null);
              }}
              className={`stencil flex-1 px-3 py-3 text-xs ${
                tab === key ? "bg-lime text-ink" : "bg-paper text-ink-muted"
              } ${i === 1 ? "border-l-2 border-line" : ""}`}
            >
              {label}
            </button>
          ))}
        </div>

        <form className="p-4" onSubmit={submit}>
          <label className="stencil block text-ink-muted" htmlFor="email">
            Email
          </label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 w-full border-2 border-line bg-paper px-3 py-2 font-mono text-sm"
          />

          <label className="stencil mt-4 block text-ink-muted" htmlFor="password">
            Password
          </label>
          <input
            id="password"
            type="password"
            required
            minLength={6}
            autoComplete={tab === "in" ? "current-password" : "new-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full border-2 border-line bg-paper px-3 py-2 font-mono text-sm"
          />

          <button
            type="submit"
            disabled={busy}
            className="stencil mt-6 w-full border-2 border-line bg-ink px-3 py-3 text-xs text-background hard-sm disabled:opacity-50"
          >
            {busy ? "Working" : tab === "in" ? "Sign in" : "Create account"}
          </button>

          {error && (
            <p className="mt-4 border-2 border-tie bg-paper p-3 font-mono text-xs text-tie">
              {error}
            </p>
          )}
          {message && <p className="mt-4 font-mono text-xs text-ink-muted">{message}</p>}
        </form>
      </div>
    </main>
  );
}
