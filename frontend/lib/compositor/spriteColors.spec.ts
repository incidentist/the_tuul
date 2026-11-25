import { describe, expect, it } from "vitest";
import { decodeSpriteColor, encodeSpriteColor, SPRITE_PARTS } from "./spriteColors";

describe("sprite colors", () => {
  it("encode every part of every syllable, up to the last", () => {
    const seen = new Set<number>();
    for (const syllable of [0, 1, 255, 256, 65_535, 2 ** 21 - 2]) {
      SPRITE_PARTS.forEach((_, part) => {
        for (const leaving of [false, true]) {
          const color = encodeSpriteColor(syllable, part, leaving);
          expect(color).toBeGreaterThan(0);
          expect(color).toBeLessThanOrEqual(0xffffff);
          expect(decodeSpriteColor(color)).toEqual({ syllable, part, leaving });
          seen.add(color);
        }
      });
    }
    expect(seen.size).toBe(6 * SPRITE_PARTS.length * 2);
  });

  it("are never black", () => {
    expect(decodeSpriteColor(0).syllable).toBe(-1);
  });
});
