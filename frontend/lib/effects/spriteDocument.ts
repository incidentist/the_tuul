// Writes the subtitles with a unique color for each part of each syllable.
// The compositor needs these colors to move the syllables that libass draws.

import { encodeSpriteColor, SPRITE_PARTS, SpritePart } from "@/lib/compositor/spriteColors";
import type { SceneLine } from "@/lib/scene";
import type { FontLibrary } from "@/lib/textWidth";
import {
  DEFAULT_HIGHLIGHT_MODE,
  LYRICS_LAYER,
  renderAssDocument,
  screenStyle,
  stillAssEvents,
  StyledScene,
  SyllableColors,
} from "@/lib/timing";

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

function exitStart({ shownUntil, fadeOut }: SceneLine): number {
  return shownUntil - fadeOut;
}

function parseStyleColor(value: string): number {
  const bgr = parseInt(value.slice(-6), 16);
  return ((bgr & 0xff) << 16) | (bgr & 0xff00) | (bgr >> 16);
}

function idColors(syllable: number, leaving = false): SyllableColors {
  return Object.fromEntries(
    SPRITE_PARTS.map((name, part) => [name, assColor(encodeSpriteColor(syllable, part, leaving))]),
  ) as unknown as SyllableColors;
}

/**
 * Write the events of the leaving lines, which look as they did when they started to leave.
 */
function leavingEvents(styled: StyledScene, fonts: FontLibrary, exitTime: number): string {
  const { scene } = styled;
  const colors = scene.syllables.map(({ kind, start, line, screen }, i): SyllableColors => {
    const ids = idColors(i, true);
    const mode = screenStyle(styled, screen).options.highlightMode ?? DEFAULT_HIGHLIGHT_MODE;
    const isUnsung = kind === "sung" && (mode === "none" || start >= exitStart(scene.lines[line]));
    return isUnsung ? { ...ids, sung: ids.unsung } : ids;
  });
  const lines = scene.lines.map((line) => ({
    ...line,
    shownFrom: exitStart(line),
    shownUntil: exitStart(line) + exitTime,
    fadeIn: 0,
    fadeOut: 0,
  }));
  return stillAssEvents({ ...styled, scene: { ...scene, lines }, colors }, fonts, LYRICS_LAYER + 1);
}

/**
 * Create the sprite document, and list the original colors that it replaces.
 * libass draws the same bitmaps as for the normal subtitles. Only their colors differ.
 * With an exit time, each line ends when its fade-out would start, and leaves for that long.
 */
export function spriteDocument(
  styled: StyledScene,
  fonts: FontLibrary,
  exitTime = 0,
): SpriteDocument {
  const { scene } = styled;
  const { syllables } = scene;
  const colors = syllables.map((_, syllable) => idColors(syllable));
  const lines = scene.lines.map((line) => ({ ...line, shownUntil: exitStart(line), fadeOut: 0 }));
  const ass =
    exitTime > 0
      ? renderAssDocument({ ...styled, scene: { ...scene, lines }, colors }, fonts) +
        leavingEvents(styled, fonts, exitTime)
      : renderAssDocument({ ...styled, colors }, fonts);
  return {
    ass,
    colors: syllables.flatMap(({ screen }) => {
      const { displayParams } = screenStyle(styled, screen);
      return SPRITE_PARTS.map((name) =>
        parseStyleColor(displayParams[STYLE_FIELDS[name]] as string),
      );
    }),
  };
}
