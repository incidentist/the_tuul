import { describe, expect, it } from "vitest";
import { FULL_QUALITY, Governor, QUALITY_STEPS, updateGovernor } from "./governor";

const after = (governor: Governor, milliseconds: number, frames: number) =>
  Array.from({ length: frames }).reduce<Governor>((g) => updateGovernor(g, milliseconds), governor);

describe("the preview's quality", () => {
  it("goes down after several slow frames in a row, and not after one", () => {
    expect(after(FULL_QUALITY, 40, 5).step).toBe(0);
    expect(updateGovernor(after(FULL_QUALITY, 40, 5), 10)).toMatchObject({
      step: 0,
      slowFrames: 0,
    });
    expect(after(FULL_QUALITY, 40, 6).step).toBe(1);
  });

  it("stops at the lowest step, after lowering the resolution before the frame rate", () => {
    expect(after(FULL_QUALITY, 200, 1000).step).toBe(QUALITY_STEPS.length - 1);
    expect(QUALITY_STEPS.findIndex(({ frameMs }) => frameMs > 0)).toBeGreaterThan(
      QUALITY_STEPS.findIndex(({ scale }) => scale < 1),
    );
  });

  it("comes back up slowly once the frames are fast again", () => {
    const low = after(FULL_QUALITY, 40, 6);

    expect(after(low, 3, 89).step).toBe(1);
    expect(after(low, 3, 90).step).toBe(0);
    expect(after(low, 15, 1000).step).toBe(1);
  });
});
