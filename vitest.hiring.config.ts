import { defineConfig } from "vitest/config";

// Test the actual handler without TanStack's server-RPC compilation.
export default defineConfig({
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname } },
  test: {
    environment: "node",
    maxWorkers: 2,
    include: ["src/domain/__tests__/hire-*.test.ts", "src/domain/__tests__/desks.test.ts"],
  },
});