import { defineConfig } from "vitest/config";
export default defineConfig({
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname } },
  test: { environment: "node", maxWorkers: 2, include: [
    "src/domain/__tests__/order-recovery.test.ts", "src/domain/__tests__/order-exposure.test.ts", "src/domain/__tests__/entry-fill-protection.test.ts",
    "src/domain/__tests__/gate-reads.test.ts", "src/domain/__tests__/safety-gate.test.ts",
    "src/domain/__tests__/hedge-point.test.ts", "src/lib/__tests__/funds-reservation.test.ts", "src/lib/__tests__/order-decision.test.ts",
    "src/lib/__tests__/paper-guard.test.ts",
    "src/lib/__tests__/kill-switch-midrun.test.ts", "src/lib/__tests__/robinhood-desk.test.ts",
  ] },
});
