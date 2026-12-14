import { defineConfig } from "vitest/config";
export default defineConfig({
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname } },
  test: { environment: "node", maxWorkers: 2, include: [
    "src/domain/__tests__/trade-idea.test.ts", "src/domain/__tests__/scan-fact-check.test.ts",
    "src/domain/__tests__/bell-run.test.ts", "src/lib/__tests__/think-tank-cycle.test.ts",
    "src/lib/__tests__/scan-collect.test.ts", "src/lib/__tests__/v14-paper-close.test.ts", "src/lib/__tests__/scan-blocked-read.test.ts", "src/domain/__tests__/paper-close-credit.test.ts",
  ] },
});
