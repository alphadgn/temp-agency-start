import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  RainbowKitAuthenticationProvider,
  RainbowKitProvider,
  createAuthenticationAdapter,
  getDefaultConfig,
  lightTheme,
  type AuthenticationStatus,
} from "@rainbow-me/rainbowkit";
import "@rainbow-me/rainbowkit/styles.css";
import { WagmiProvider, useAccount } from "wagmi";
import { mainnet, robinhood } from "wagmi/chains";
import { createSiweMessage } from "viem/siwe";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { myTemps } from "@/lib/chain.functions";
import { siweNonce, siweSignIn } from "@/lib/siwe.functions";
import { SIGN_IN_STATEMENT, walletOfUser } from "@/domain/wallet-auth";

/**
 * Wallet connect and sign-in, through RainbowKit. Connecting opens the
 * wallet; signing the EIP-4361 message is what logs the holder in. There is no
 * other login.
 */

const WALLETCONNECT_PROJECT_ID: string = import.meta.env["VITE_WALLETCONNECT_PROJECT_ID"] ?? "";

if (!WALLETCONNECT_PROJECT_ID && typeof window !== "undefined") {
  console.warn(
    "[wallet] VITE_WALLETCONNECT_PROJECT_ID is not set: browser wallets work, WalletConnect (QR / mobile) will not.",
  );
}

const wagmiConfig = getDefaultConfig({
  appName: "TEMP Agency",
  projectId: WALLETCONNECT_PROJECT_ID || "missing-walletconnect-project-id",
  chains: [robinhood, mainnet],
  ssr: true,
});

const theme = lightTheme({
  accentColor: "#b5e425",
  accentColorForeground: "#1b1f2a",
  borderRadius: "none",
  fontStack: "system",
});

export function Web3Provider({ children }: { children: ReactNode }) {
  return (
    <WagmiProvider config={wagmiConfig}>
      <WalletAuth>{children}</WalletAuth>
    </WagmiProvider>
  );
}

function WalletAuth({ children }: { children: ReactNode }) {
  const { user, ready, signOut } = useAuth();
  const queryClient = useQueryClient();
  const nonceFn = useServerFn(siweNonce);
  const signInFn = useServerFn(siweSignIn);
  const holdingsFn = useServerFn(myTemps);

  const signedInAs = walletOfUser(user);
  const status: AuthenticationStatus = !ready
    ? "loading"
    : signedInAs
      ? "authenticated"
      : "unauthenticated";

  const adapter = useMemo(
    () =>
      createAuthenticationAdapter({
        getNonce: () => nonceFn(),
        createMessage: ({ nonce, address, chainId }) =>
          createSiweMessage({
            domain: window.location.host,
            uri: window.location.origin,
            address,
            chainId,
            nonce,
            statement: SIGN_IN_STATEMENT,
            version: "1",
            issuedAt: new Date(),
            expirationTime: new Date(Date.now() + 10 * 60 * 1000),
          }),
        verify: async ({ message, signature }) => {
          const { tokenHash } = await signInFn({ data: { message, signature } });
          const { error } = await supabase.auth.verifyOtp({
            token_hash: tokenHash,
            type: "magiclink",
          });
          if (error) throw new Error(error.message);
          await queryClient.invalidateQueries();
          // A fresh read of the contract for the wallet that just signed in.
          void holdingsFn({ data: { refresh: true } })
            .then((held) => queryClient.setQueryData(["held-temps"], held))
            .catch(() => undefined);
          return true;
        },
        signOut: async () => {
          await signOut();
          queryClient.clear();
        },
      }),
    [nonceFn, signInFn, holdingsFn, queryClient, signOut],
  );

  return (
    <RainbowKitAuthenticationProvider adapter={adapter} status={status}>
      <RainbowKitProvider theme={theme} modalSize="compact" appInfo={{ appName: "TEMP Agency" }}>
        <SessionFollowsWallet />
        {children}
      </RainbowKitProvider>
    </RainbowKitAuthenticationProvider>
  );
}

/**
 * The session belongs to one address. Switching account in the wallet, or
 * disconnecting it, ends the session so the next address has to sign again.
 * An old email-and-password session is ended too: the wallet is the only login.
 */
function SessionFollowsWallet() {
  const { user, ready, signOut } = useAuth();
  const queryClient = useQueryClient();
  const { address, status } = useAccount();
  const previous = useRef(status);

  useEffect(() => {
    const was = previous.current;
    previous.current = status;
    if (!ready || !user) return;

    const signedInAs = walletOfUser(user);
    const end = () => {
      void signOut().then(() => queryClient.clear());
    };

    if (!signedInAs) return end();
    if (status === "connected" && address && address.toLowerCase() !== signedInAs) return end();
    if (was === "connected" && status === "disconnected") return end();
  }, [ready, user, address, status, signOut, queryClient]);

  return null;
}
