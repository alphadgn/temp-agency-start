import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import {
  ConnectButton,
  RainbowKitAuthenticationProvider,
  RainbowKitProvider,
  createAuthenticationAdapter,
  getDefaultConfig,
  darkTheme,
  lightTheme,
  type AuthenticationStatus,
} from "@rainbow-me/rainbowkit";
import "@rainbow-me/rainbowkit/styles.css";
import {
  baseAccount,
  injectedWallet,
  metaMaskWallet,
  okxWallet,
  phantomWallet,
  rabbyWallet,
  rainbowWallet,
  trustWallet,
  walletConnectWallet,
  zerionWallet,
} from "@rainbow-me/rainbowkit/wallets";
import { WagmiProvider, useAccount } from "wagmi";
import { mainnet, robinhood } from "wagmi/chains";
import { createSiweMessage } from "viem/siwe";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { myTemps } from "@/lib/chain.functions";
import { siweNonce, siweSignIn } from "@/lib/siwe.functions";
import { SIGN_IN_STATEMENT, walletOfUser } from "@/domain/wallet-auth";
import { markWalletLoaded, useWalletSlots } from "@/lib/wallet-slots";
import { cn } from "@/lib/utils";
import { useTheme } from "@/lib/theme";

/**
 * Wallet connect and sign-in, through RainbowKit. Connecting opens the
 * wallet; signing the EIP-4361 message is what logs the holder in. There is no
 * other login.
 */

// Public by design: the WalletConnect (Reown) project id ships in the browser bundle.
const WALLETCONNECT_PROJECT_ID: string =
  import.meta.env["VITE_WALLETCONNECT_PROJECT_ID"] || "255b819842967ced834e28112f5d3ab2";

/**
 * The wallet list. RainbowKit's phone layout only shows wallets named here (it
 * skips wallets the browser merely announces), so the wallet whose in-app
 * browser the page is open in must be listed: "Browser Wallet" connects to
 * whatever wallet the browser carries (Zerion, Rabby, Trust, OKX, ...), and is
 * put first whenever there is one.
 */
const hasBrowserWallet =
  typeof window !== "undefined" && !!(window as { ethereum?: unknown }).ethereum;

const wallets = [
  ...(hasBrowserWallet ? [{ groupName: "This browser", wallets: [injectedWallet] }] : []),
  {
    groupName: "Popular",
    wallets: [
      zerionWallet,
      metaMaskWallet,
      rainbowWallet,
      baseAccount,
      trustWallet,
      okxWallet,
      rabbyWallet,
      phantomWallet,
      walletConnectWallet,
    ],
  },
];

const wagmiConfig = getDefaultConfig({
  appName: "TEMP Agency",
  projectId: WALLETCONNECT_PROJECT_ID,
  chains: [robinhood, mainnet],
  wallets,
  ssr: false,
});

const THEME_OPTIONS = {
  accentColor: "#b5e425",
  accentColorForeground: "#1b1f2a",
  borderRadius: "none",
  fontStack: "system",
} as const;
const walletThemes = { light: lightTheme(THEME_OPTIONS), dark: darkTheme(THEME_OPTIONS) };

/**
 * The one wallet tree. It is rendered beside the app, in the browser only, and
 * puts the real wallet button into every <WalletConnect /> slot on the page.
 */
export function Web3Root() {
  const slots = useWalletSlots();
  useEffect(() => markWalletLoaded(), []);
  return (
    <WagmiProvider config={wagmiConfig}>
      <WalletAuth>
        {slots.map((slot) => createPortal(<WalletButton />, slot.el, String(slot.id)))}
      </WalletAuth>
    </WagmiProvider>
  );
}

const BUTTON = "stencil border-2 border-line px-2 py-2 text-[10px] hard-sm sm:px-3 sm:text-xs";

function WalletButton() {
  return (
    <ConnectButton.Custom>
      {({
        account,
        chain,
        mounted,
        authenticationStatus,
        openConnectModal,
        openAccountModal,
        openChainModal,
      }) => {
        const ready = mounted && authenticationStatus !== "loading";
        const signedIn = ready && !!account && !!chain && authenticationStatus === "authenticated";

        return (
          <div
            className="relative"
            aria-hidden={!ready}
            style={ready ? undefined : { opacity: 0, pointerEvents: "none", userSelect: "none" }}
          >
            {!account || !chain ? (
              <button type="button" onClick={openConnectModal} className={cn(BUTTON, "bg-lime")}>
                Connect wallet
              </button>
            ) : !signedIn ? (
              <button type="button" onClick={openConnectModal} className={cn(BUTTON, "bg-lime")}>
                Verify wallet
              </button>
            ) : chain.unsupported ? (
              <button type="button" onClick={openChainModal} className={cn(BUTTON, "bg-tie")}>
                Wrong network
              </button>
            ) : (
              <button
                type="button"
                onClick={openAccountModal}
                className={cn(BUTTON, "flex items-center gap-2 bg-paper")}
              >
                <span
                  aria-hidden
                  className="inline-block h-2 w-2 border border-line bg-[color:var(--status-on,#2a5a29)]"
                />
                {account.displayName}
              </button>
            )}
          </div>
        );
      }}
    </ConnectButton.Custom>
  );
}

function WalletAuth({ children }: { children: ReactNode }) {
  const { user, ready, signOut } = useAuth();
  const queryClient = useQueryClient();
  const nonceFn = useServerFn(siweNonce);
  const signInFn = useServerFn(siweSignIn);
  const holdingsFn = useServerFn(myTemps);
  const navigate = useNavigate();
  const siteTheme = useTheme();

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
          // Signed in from the front page: take the holder straight to their TEMPs.
          if (window.location.pathname === "/") void navigate({ to: "/hire" });
          return true;
        },
        signOut: async () => {
          await signOut();
          queryClient.clear();
        },
      }),
    [nonceFn, signInFn, holdingsFn, queryClient, signOut, navigate],
  );

  return (
    <RainbowKitAuthenticationProvider adapter={adapter} status={status}>
      <RainbowKitProvider theme={walletThemes[siteTheme]} modalSize="compact" appInfo={{ appName: "TEMP Agency" }}>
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
