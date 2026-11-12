import { describe, expect, it, vi } from "vitest";
import { attemptAssignment } from "@/components/AssignAction";

describe("unavailable Assign is feedback only", () => {
  it.each(["Needs Junior Trader · 1 rung short.", "Choose a TEMP first.", "Already assigned.", "Hiring in progress."])("does not write when blocked: %s", (reason) => {
    const write = vi.fn();
    expect(attemptAssignment(reason, write)).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });
  it("still invokes the existing assignment callback when available", () => {
    const write = vi.fn();
    expect(attemptAssignment(null, write)).toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
  });
});