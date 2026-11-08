import { expect, it } from "vitest";
import { balanceConfirmationProblem, type BalanceSnapshot } from "../balance-confirmation";
const b: BalanceSnapshot = { venue: "kraken", totalUsd: 27.94, availableUsd: 6, complete: true, readAtMs: 1000, note: "Kraken" };
it("never confirms unknown or incomplete real balances", () => { expect(balanceConfirmationProblem({ ...b, totalUsd: null }, 1001)).not.toBeNull(); expect(balanceConfirmationProblem({ ...b, complete: false }, 1001)).not.toBeNull(); });
it("requires a balance read no more than five minutes old", () => { expect(balanceConfirmationProblem(b, 301001)).not.toBeNull(); expect(balanceConfirmationProblem(b, 1001)).toBeNull(); });
it("does not treat a real zero as an unknown balance", () => { expect(balanceConfirmationProblem({ ...b, totalUsd: 0, availableUsd: 0 }, 1001)).toBeNull(); });