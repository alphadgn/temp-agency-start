import { useEffect, useRef } from "react";

import { registerSlot, useWalletLoaded } from "@/lib/wallet-slots";
import { cn } from "@/lib/utils";

/**
 * Connect, then sign in: RainbowKit opens the wallet, and once an account is
 * connected it asks for the sign-in message. Signing is the login. Ownership
 * of a TEMP is still read from the contract, never from the signature.
 *
 * This is only a slot. The wallet libraries never load on the server; in the
 * browser the wallet tree (src/lib/web3.tsx) renders the real button in here.
 */

const BUTTON = "stencil border-2 border-line px-2 py-2 text-[10px] hard-sm sm:px-3 sm:text-xs";

export function WalletConnect({ className }: { className?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const loaded = useWalletLoaded();

  useEffect(() => {
    if (!ref.current) return;
    return registerSlot(ref.current);
  }, []);

  return (
    <div className={cn("relative", className)}>
      <div ref={ref} />
      {!loaded && (
        <button type="button" disabled className={cn(BUTTON, "bg-lime opacity-70")}>
          Connect wallet
        </button>
      )}
    </div>
  );
}
