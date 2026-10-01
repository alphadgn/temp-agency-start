import { ConnectButton } from "@rainbow-me/rainbowkit";

import { cn } from "@/lib/utils";

/**
 * Connect, then sign in: RainbowKit opens the wallet, and once an account is
 * connected it asks for the sign-in message. Signing is the login. Ownership
 * of a TEMP is still read from the contract, never from the signature.
 */

const BUTTON = "stencil border-2 border-line px-2 py-2 text-[10px] hard-sm sm:px-3 sm:text-xs";

export function WalletConnect({ className }: { className?: string }) {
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
            className={cn("relative", className)}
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
