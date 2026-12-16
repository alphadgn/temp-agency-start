import { defineConfig } from "vitest/config";
export default defineConfig({
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname } },
  test: { environment: "node", maxWorkers: 2, include: ["src/lib/__tests__/signal-intake.test.ts", "src/lib/__tests__/intern.test.ts", "src/domain/__tests__/signal-parse.test.ts", "src/domain/__tests__/intern.test.ts", "src/domain/__tests__/trade-idea.test.ts"] },
});
