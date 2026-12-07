import { defineConfig } from "vitest/config";
export default defineConfig({
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname } },
  test: { environment: "node", maxWorkers: 2, include: ["src/domain/__tests__/strategy-views.test.ts"] },
});