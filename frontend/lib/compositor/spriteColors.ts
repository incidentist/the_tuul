// Encodes a part of a syllable as a color, so that libass's bitmaps can be told apart.

// The parts that libass draws for a syllable. Their order is part of the encoding.
export const SPRITE_PARTS = ["sung", "unsung", "outline", "shadow"] as const;

export type SpritePart = (typeof SPRITE_PARTS)[number];

const SYLLABLE_BITS = 21;

// The part comes after the syllable and one bit for whether its line is leaving.
const PART_SHIFT = SYLLABLE_BITS + 1;

/**
 * Encode a part of a syllable as a color, 0xRRGGBB. It is never black.
 */
export function encodeSpriteColor(syllable: number, part: number, leaving = false): number {
  return (part << PART_SHIFT) | (Number(leaving) << SYLLABLE_BITS) | (syllable + 1);
}

export function decodeSpriteColor(color: number): {
  syllable: number;
  part: number;
  leaving: boolean;
} {
  return {
    syllable: (color & ((1 << SYLLABLE_BITS) - 1)) - 1,
    part: color >>> PART_SHIFT,
    leaving: ((color >>> SYLLABLE_BITS) & 1) === 1,
  };
}
