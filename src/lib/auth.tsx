import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";

import { walletOfUser } from "@/domain/wallet-auth";
import { supabase } from "@/integrations/supabase/client";

interface AuthValue {
  readonly session: Session | null;
  readonly user: User | null;
  /** False until the first session read has come back. */
  readonly ready: boolean;
  readonly signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthValue>({
  session: null,
  user: null,
  ready: false,
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      setReady(true);
    });
    void supabase.auth.getSession().then(({ data: got }) => {
      setSession(got.session);
      setReady(true);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const value = useMemo<AuthValue>(
    () => ({
      session,
      user: session?.user ?? null,
      ready,
      signOut: async () => {
        await supabase.auth.signOut();
      },
    }),
    [session, ready],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  return useContext(AuthContext);
}

/**
 * The signed-in user only after the server confirms the session.
 * A local session with no wallet does not count.
 */
export function useVerifiedWallet(): { user: User | null; ready: boolean } {
  const { session, ready } = useAuth();
  const [user, setUser] = useState<User | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (!ready) return;
    if (!session?.access_token) {
      setUser(null);
      setChecked(true);
      return;
    }
    let cancelled = false;
    setChecked(false);
    void supabase.auth.getUser().then(({ data, error }) => {
      if (cancelled) return;
      setUser(!error && data.user && walletOfUser(data.user) ? data.user : null);
      setChecked(true);
    });
    return () => {
      cancelled = true;
    };
  }, [ready, session?.access_token]);

  return { user, ready: ready && checked };
}
