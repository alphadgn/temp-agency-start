// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { mcpPlugin } from "@lovable.dev/mcp-js/stacks/tanstack/vite";
import type { Plugin } from "vite";
import { fileURLToPath } from "node:url";

const EVENTS_PACKAGE = fileURLToPath(new URL("./node_modules/events/events.js", import.meta.url));

/**
 * WalletConnect does `new EventEmitter()` from Node's `events`. In the browser
 * build Vite replaced that with an empty stub, so pairing crashed on iPhone
 * ("undefined is not a constructor (new Fe.EventEmitter)"). Browser code gets
 * the `events` npm package instead; the server keeps the runtime's own module.
 */
function browserEvents(): Plugin {
  return {
    name: "temp-agency:browser-events",
    enforce: "pre",
    applyToEnvironment: (env) => env.config.consumer === "client",
    resolveId(id) {
      if (id !== "events" && id !== "node:events") return null;
      if (process.env.DEBUG_BROWSER_EVENTS) console.warn("[browser-events]", id, "->", EVENTS_PACKAGE);
      return EVENTS_PACKAGE;
    },
  };
}

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  plugins: [mcpPlugin(), browserEvents()],
});
