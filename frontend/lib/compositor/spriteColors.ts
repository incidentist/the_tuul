// Encodes a part of a syllable as a color, so that libass's bitmaps can be told apart.

// The parts that libass draws for a syllable. Their order is part of the encoding.
export const SPRITE_PARTS = ["sung", "unsung", "outline", "shadow"] as const;

export type SpritePart = (typeof SPRITE_PARTS)[number];

const SYLLABLE_BITS = 22;

/**
 * Encode a part of a syllable as a color, 0xRRGGBB. It is never black.
 */
export function encodeSpriteColor(syllable: number, part: number): number {
  return (part << SYLLABLE_BITS) | (syllable + 1);
}

export function decodeSpriteColor(color: number): { syllable: number; part: number } {
  return {
    syllable: (color & ((1 << SYLLABLE_BITS) - 1)) - 1,
    part: color >>> SYLLABLE_BITS,
  };
}
