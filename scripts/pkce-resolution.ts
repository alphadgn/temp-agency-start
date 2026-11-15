import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

// pkce-challenge 5.x exports only browser/node conditions, not workerd.
// Its browser implementation uses Web Crypto, which both Workers and browsers provide.
export const PKCE_WEB_ENTRY = fileURLToPath(new URL("../node_modules/pkce-challenge/dist/index.browser.js", import.meta.url));

export function webCryptoPkce(): Plugin {
  return {
    name: "temp-agency:web-crypto-pkce",
    enforce: "pre",
    resolveId(id) {
      return id === "pkce-challenge" ? PKCE_WEB_ENTRY : null;
    },
  };
}