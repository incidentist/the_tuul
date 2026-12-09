// Computes where the effects place each syllable, and packs the bitmaps into textures.

import type { Layout, Sprite, Tint } from "@/lib/effects";
import { decodeSpriteColor, SpritePart } from "./spriteColors";

// It transforms the point (x, y) to (ax + cy + e, bx + dy + f).
export type Affine = [a: number, b: number, c: number, d: number, e: number, f: number];

type Channels = [red: number, green: number, blue: number];

// Several tints combined: the share of the original color to keep, and the color to add.
export interface CombinedTint {
  kept: number;
  added: Channels;
}

export interface Placement {
  matrix: Affine;
  // The scale that the matrix applies.
  scale: number;
  opacity: number;
  fill: CombinedTint;
  outline: CombinedTint;
  order: number;
}

const NO_TINT: CombinedTint = { kept: 1, added: [0, 0, 0] };

export const UNCHANGED: Placement = {
  matrix: [1, 0, 0, 1, 0, 0],
  scale: 1,
  opacity: 1,
  fill: NO_TINT,
  outline: NO_TINT,
  order: 0,
};

// libass draws the text of sprites this many times larger than the frame,
// so that it stays sharp when it is enlarged or lies between two pixels.
// A whole number keeps text at rest sharp too, since each pixel is the mean of whole texels.
export const TEXT_SCALE = 2;

/**
 * Combine two matrices, applying `first` before `second`.
 */
function combineMatrices(first: Affine, second: Affine): Affine {
  const [a, b, c, d, e, f] = first;
  const [A, B, C, D, E, F] = second;
  return [
    A * a + C * b,
    B * a + D * b,
    A * c + C * d,
    B * c + D * d,
    A * e + C * f + E,
    B * e + D * f + F,
  ];
}

function spriteMatrix(
  { scale = 1, rotation = 0, dx = 0, dy = 0 }: Sprite,
  pivot: { x: number; y: number },
): Affine {
  const angle = (rotation * Math.PI) / 180;
  const cos = Math.cos(angle) * scale;
  const sin = Math.sin(angle) * scale;
  return [
    cos,
    sin,
    -sin,
    cos,
    pivot.x - cos * pivot.x + sin * pivot.y + dx,
    pivot.y - sin * pivot.x - cos * pivot.y + dy,
  ];
}

/**
 * Split a color into channels from 0 to 1.
 */
function channels(rgb: number): Channels {
  return [(rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255];
}

/**
 * Add a tint on top of the combined ones.
 */
function addTint({ kept, added }: CombinedTint, tint: Tint | undefined): CombinedTint {
  if (!tint) {
    return { kept, added };
  }
  const amount = Math.min(1, Math.max(0, tint.amount));
  const color = channels(parseInt(tint.color.slice(1, 7), 16));
  return {
    kept: kept * (1 - amount),
    added: added.map((value, i) => value * (1 - amount) + color[i] * amount) as Channels,
  };
}

/**
 * Get the color to draw a syllable's part in, from its original color as 0xRRGGBB.
 */
export function partColor(rgb: number, part: SpritePart, { fill, outline }: Placement): Channels {
  if (part === "shadow") {
    return channels(rgb);
  }
  const { kept, added } = part === "outline" ? outline : fill;
  return channels(rgb).map((value, i) => value * kept + added[i]) as Channels;
}

/**
 * Get the placement of every syllable that the effects change.
 * The changes of several effects are combined in order. Syllables that draw nothing are left out.
 */
export function placements(
  frames: (Sprite[] | undefined)[],
  layout: Layout,
): Map<number, Placement> {
  const placed = new Map<number, Placement>();
  for (const sprite of frames.flatMap((sprites) => sprites ?? [])) {
    const box = layout.boxes[sprite.syllable];
    if (!box) {
      continue;
    }
    const pivot = sprite.pivot ?? { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
    const before = placed.get(sprite.syllable) ?? UNCHANGED;
    placed.set(sprite.syllable, {
      matrix: combineMatrices(before.matrix, spriteMatrix(sprite, pivot)),
      scale: before.scale * (sprite.scale ?? 1),
      opacity: before.opacity * Math.min(1, Math.max(0, sprite.opacity ?? 1)),
      fill: addTint(before.fill, sprite.fill),
      outline: addTint(before.outline, sprite.outline),
      order: before.order + (sprite.order ?? 0),
    });
  }
  return placed;
}

/**
 * Sort the bitmaps in the order to draw them.
 * Bitmaps of the same order stay as libass sorted them, with a line's outlines under its letters.
 */
export function sortByOrder<T extends { color: number }>(
  bitmaps: T[],
  placed: Map<number, Placement>,
): T[] {
  const order = ({ color }: T) => placed.get(decodeSpriteColor(color >>> 8).syllable)?.order ?? 0;
  return [...bitmaps].sort((a, b) => order(a) - order(b));
}

// The bitmaps that go in one texture: the position of each one, and the total height.
export interface Sheet {
  places: { x: number; y: number }[];
  height: number;
}

/**
 * Pack the bitmaps into rows, in order. A new sheet starts when a bitmap doesn't fit.
 */
export function packSheets(
  bitmaps: { w: number; h: number }[],
  width: number,
  maxHeight: number,
): Sheet[] {
  const all: Sheet[] = [];
  let sheet: Sheet = { places: [], height: 0 };
  let x = 0;
  let y = 0;
  for (const { w, h } of bitmaps) {
    if (x > 0 && x + w > width) {
      x = 0;
      y = sheet.height;
    }
    if (sheet.places.length === 0 || y + h > maxHeight) {
      x = 0;
      y = 0;
      sheet = { places: [], height: 0 };
      all.push(sheet);
    }
    sheet.places.push({ x, y });
    sheet.height = Math.max(sheet.height, y + h);
    x += w;
  }
  return all;
}
