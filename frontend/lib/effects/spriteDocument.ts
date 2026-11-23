// Writes the subtitles with a unique color for each part of each syllable.
// The compositor needs these colors to move the syllables that libass draws.

import { encodeSpriteColor, SPRITE_PARTS, SpritePart } from "@/lib/compositor/spriteColors";
import type { FontLibrary } from "@/lib/textWidth";
import { renderAssDocument, screenStyle, StyledScene, SyllableColors } from "@/lib/timing";

export interface SpriteDocument {
  ass: string;
  // The original colors as 0xRRGGBB, by syllable and then in the order of SPRITE_PARTS.
  colors: number[];
}

const STYLE_FIELDS: Record<SpritePart, string> = {
  sung: "PrimaryColour",
  unsung: "SecondaryColour",
  outline: "OutlineColour",
  shadow: "BackColour",
};

/**
 * Format a color for ASS, which puts blue first.
 */
function assColor(color: number): string {
  const [red, green, blue] = [color >> 16, (color >> 8) & 0xff, color & 0xff];
  const bgr = (blue << 16) | (green << 8) | red;
  return `&H${bgr.toString(16).padStart(6, "0").toUpperCase()}&`;
}

function parseStyleColor(value: string): number {
  const bgr = parseInt(value.slice(-6), 16);
  return ((bgr & 0xff) << 16) | (bgr & 0xff00) | (bgr >> 16);
}

/**
 * Create the sprite document, and list the original colors that it replaces.
 * libass draws the same bitmaps as for the normal subtitles. Only their colors differ.
 */
export function spriteDocument(styled: StyledScene, fonts: FontLibrary): SpriteDocument {
  const { syllables } = styled.scene;
  const idColors = syllables.map((_, syllable) =>
    Object.fromEntries(
      SPRITE_PARTS.map((name, part) => [name, assColor(encodeSpriteColor(syllable, part))]),
    ),
  ) as unknown as SyllableColors[];
  return {
    ass: renderAssDocument({ ...styled, colors: idColors }, fonts),
    colors: syllables.flatMap(({ screen }) => {
      const { displayParams } = screenStyle(styled, screen);
      return SPRITE_PARTS.map((name) =>
        parseStyleColor(displayParams[STYLE_FIELDS[name]] as string),
      );
    }),
  };
}
