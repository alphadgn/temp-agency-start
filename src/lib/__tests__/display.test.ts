import { afterEach, describe, expect, it, vi } from "vitest";
import { DISPLAY_BOOT_SCRIPT, DISPLAY_KEY, normalizeDisplay, setDisplay } from "../display";

afterEach(() => vi.unstubAllGlobals());
describe("device display preference", () => {
  it("defaults to Classic for missing or invalid values", () => {
    expect(normalizeDisplay(null)).toBe("classic");
    expect(normalizeDisplay("invalid")).toBe("classic");
    expect(normalizeDisplay("smooth")).toBe("smooth");
  });
  it("persists Smooth on html without changing the theme", () => {
    const root = { dataset: { display: "classic" }, className: "dark" };
    const setItem = vi.fn();
    vi.stubGlobal("document", { documentElement: root });
    vi.stubGlobal("localStorage", { setItem });
    setDisplay("smooth");
    expect(root.dataset.display).toBe("smooth");
    expect(root.className).toBe("dark");
    expect(setItem).toHaveBeenCalledWith(DISPLAY_KEY, "smooth");
    setDisplay("classic");
    expect(root.dataset.display).toBe("classic");
  });
  it.each([null, "smooth", "classic", "corrupt"])("applies %s before paint", (value) => {
    const root = { dataset: { display: "" } };
    new Function("localStorage", "document", DISPLAY_BOOT_SCRIPT)(
      { getItem: () => value }, { documentElement: root },
    );
    expect(root.dataset.display).toBe(value === "smooth" ? "smooth" : "classic");
  });
  it("falls back to Classic when storage is blocked", () => {
    const root = { dataset: { display: "" } };
    new Function("localStorage", "document", DISPLAY_BOOT_SCRIPT)(
      { getItem: () => { throw new Error("blocked"); } }, { documentElement: root },
    );
    expect(root.dataset.display).toBe("classic");
  });
});