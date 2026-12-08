import { describe, expect, it } from "vitest";
import { boxesOverlap, boxUnion } from "./boxes";

describe("boxUnion", () => {
  it("contains all the boxes", () => {
    expect(
      boxUnion([
        { x0: 10, y0: 20, x1: 30, y1: 40 },
        { x0: 0, y0: 25, x1: 15, y1: 50 },
      ]),
    ).toEqual({ x0: 0, y0: 20, x1: 30, y1: 50 });
  });
});

describe("boxesOverlap", () => {
  const box = { x0: 0, y0: 0, x1: 10, y1: 10 };

  it("is true for boxes that share an area", () => {
    expect(boxesOverlap(box, { x0: 5, y0: 5, x1: 15, y1: 15 })).toBe(true);
  });

  it("is false for boxes that only touch, or are apart", () => {
    expect(boxesOverlap(box, { x0: 10, y0: 0, x1: 20, y1: 10 })).toBe(false);
    expect(boxesOverlap(box, { x0: 0, y0: 20, x1: 10, y1: 30 })).toBe(false);
  });
});
