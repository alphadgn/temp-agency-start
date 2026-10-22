import { describe, expect, it } from "vitest";
import { layoutEndLabels } from "../chart-labels";

const bounds = { minGap: 18, top: 14, bottom: 230 };

describe("layoutEndLabels", () => {
  it("draws two $0.00 labels at the same height once, keeping the higher priority", () => {
    const out = layoutEndLabels(
      [
        { id: "paper", text: "$0.00", y: 100 },
        { id: "collection", text: "$0.00", y: 100, priority: 1 },
      ],
      bounds,
    );
    expect(out).toEqual([{ id: "collection", text: "$0.00", y: 100, merged: ["paper"] }]);
  });

  it("pushes different labels 3px apart to at least the gap", () => {
    const out = layoutEndLabels(
      [
        { id: "a", text: "$1.00", y: 100 },
        { id: "b", text: "$2.00", y: 103 },
      ],
      bounds,
    );
    expect(out[1]!.y - out[0]!.y).toBeGreaterThanOrEqual(18);
  });

  it("returns whole pixels inside the bounds", () => {
    const out = layoutEndLabels(
      [
        { id: "a", text: "A", y: -50 },
        { id: "b", text: "B", y: 99.8 },
      ],
      { minGap: 12.2, top: 10.2, bottom: 80.8 },
    );
    expect(out.map((l) => l.y)).toEqual([11, 80]);
  });

  it("keeps the gap when crowded at the bottom edge", () => {
    const out = layoutEndLabels(
      [99, 102, 105].map((y, i) => ({ id: `${i}`, text: `${i}`, y })),
      { minGap: 18, top: 10, bottom: 100 },
    );
    expect(out[2]!.y).toBeLessThanOrEqual(100);
    expect(out[1]!.y - out[0]!.y).toBeGreaterThanOrEqual(18);
    expect(out[2]!.y - out[1]!.y).toBeGreaterThanOrEqual(18);
  });
});
