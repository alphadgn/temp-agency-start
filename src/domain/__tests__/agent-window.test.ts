import { describe, expect, it } from "vitest";

import { AGENTS_PER_WINDOW, parseJump, windowScrolls } from "@/domain/agent-window";

describe("agent window", () => {
  it("frames ten agents and scrolls only past ten", () => {
    expect(AGENTS_PER_WINDOW).toBe(10);
    expect(windowScrolls(10)).toBe(false);
    expect(windowScrolls(11)).toBe(true);
  });

  it("jumps to a TEMP number in the list, however it is typed", () => {
    expect(parseJump("1743", [25, 1743])).toEqual({ ok: true, id: 1743 });
    expect(parseJump(" #0025 ", [25, 1743])).toEqual({ ok: true, id: 25 });
  });

  it("refuses a number that is not in the list or is not a number", () => {
    expect(parseJump("99", [25, 1743]).ok).toBe(false);
    expect(parseJump("abc", [25]).ok).toBe(false);
    expect(parseJump("", [25]).ok).toBe(false);
  });
});
