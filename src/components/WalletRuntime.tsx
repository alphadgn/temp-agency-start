import { useEffect, useState, type ComponentType } from "react";

/**
 * Loads the wallet tree in the browser, after the page is up. The server build
 * never contains it: `import.meta.env.SSR` is replaced at build time, so the
 * wallet libraries are dropped from the server bundle entirely.
 */
export function WalletRuntime() {
  const [Root, setRoot] = useState<ComponentType | null>(null);

  useEffect(() => {
    let live = true;
    if (!import.meta.env.SSR) {
      void import("@/lib/web3")
        .then((m) => {
          if (live) setRoot(() => m.Web3Root);
        })
        .catch((e) => console.error("[wallet] the wallet could not load:", e));
    }
    return () => {
      live = false;
    };
  }, []);

  return Root ? <Root /> : null;
}
