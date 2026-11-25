// Measures where libass draws each syllable, by drawing each one in its own color.

import { memoize } from "lodash-es";
import { SUBTITLE_CANVAS } from "@/constants";
import type { Scene } from "@/lib/scene";
import { FontLibrary } from "@/lib/textWidth";
import type { Box } from ".";
import { SpriteDocument, spriteDocument } from "./spriteDocument";
import {
  createStyledScene,
  layOutVoices,
  renderAssDocument,
  SceneStyle,
  StyledScene,
  VoiceTrack,
} from "@/lib/timing";

const ID_LEVELS = 16;
const ID_STEP = 255 / (ID_LEVELS - 1);
// Color 0 is left out, so that a black pixel is never read as a syllable.
const ID_COUNT = ID_LEVELS ** 3 - 1;

// Fainter pixels are skipped, because their unpremultiplied channels are too rounded to decode.
export const MIN_PROBE_ALPHA = 32;

export interface ProbeSyllable {
  // Two syllables can have the same id if they are never shown together.
  id: number;
  countIn: boolean;
  // The times of the syllable's Dialogue event, rounded like its timecodes.
  shownFrom: number;
  shownUntil: number;
}

export interface LayoutProbeDocument {
  // Only the fills are drawn, and each syllable is in the color of its id.
  probe: string;
  // The same document without the id colors, to check that they don't change the layout.
  reference: string;
  // The scene that the probe measures, with the fades that the probe leaves out.
  scene: Scene;
  // Indexed like the scene's syllables.
  syllables: ProbeSyllable[];
  // The subtitles to draw sprites from, written on first use of each exit time.
  // Lines leave for `exitTime` seconds instead of fading out, unless it is 0.
  sprites: (exitTime?: number) => SpriteDocument;
}

export function encodeIdColor(id: number): [number, number, number] {
  const level = (shift: number) => Math.round(((id >> shift) & 0xf) * ID_STEP);
  return [level(8), level(4), level(0)];
}

/**
 * Decode the id from a pixel's channels, which may be slightly off.
 */
export function decodeIdColor(red: number, green: number, blue: number): number {
  const level = (channel: number) => Math.round(channel / ID_STEP);
  return (level(red) << 8) | (level(green) << 4) | level(blue);
}

function assColor(id: number): string {
  const [red, green, blue] = encodeIdColor(id);
  const hex = (n: number) => n.toString(16).padStart(2, "0").toUpperCase();
  return `&H${hex(blue)}${hex(green)}${hex(red)}&`;
}

function roundToTimecode(t: number): number {
  return Math.round(t * 100) / 100;
}

/**
 * Turn off every style's outline and shadow.
 * The caller removes the shadow offset tags, through the options.
 */
function withoutOutlines(ass: string): string {
  let fields: string[] | null = null;
  return ass
    .split("\n")
    .map((row) => {
      if (fields === null && row.startsWith("Format:")) {
        fields = row
          .slice("Format:".length)
          .split(",")
          .map((field) => field.trim());
        return row;
      }
      if (fields === null || !row.startsWith("Style:")) {
        return row;
      }
      const values = row.slice("Style:".length).split(",");
      const set = (field: string, value: string) => {
        const index = fields!.indexOf(field);
        if (index >= 0) {
          values[index] = value;
        }
      };
      set("Outline", "0");
      set("Shadow", "0");
      set("OutlineColour", "&HFF000000");
      set("BackColour", "&HFF000000");
      return `Style:${values.join(",")}`;
    })
    .join("\n");
}

/**
 * Draw a syllable's ASS text in the color of its id.
 * The tag goes after the text's own leading tags, to override the fade of a count-in mark.
 */
function withIdColor(text: string, { id, countIn }: ProbeSyllable): string {
  const color = assColor(id);
  const opaque = countIn ? "\\1a&H00&\\2a&H00&" : "";
  const tag = `{\\1c${color}\\2c${color}${opaque}}`;
  return text.replace(/^(?:\{[^}]*\})*/, (blocks) => blocks + tag);
}

function withoutShadow(style: SceneStyle): SceneStyle {
  return { ...style, options: { ...style.options, shadowX: 0, shadowY: 0 } };
}

/**
 * Create the probe and reference documents for the subtitles of these voices.
 * Both leave out fades, outlines and shadows, assuming that libass moves no glyph for them.
 * `backgroundOffset` only affects the scene's time map.
 */
export function createLayoutProbe(
  tracks: VoiceTrack[],
  songDuration: number,
  title: string,
  artist: string,
  fonts: FontLibrary = new FontLibrary(),
  backgroundOffset = 0,
): LayoutProbeDocument | null {
  if (tracks.length === 0) {
    return null;
  }
  const styled = createStyledScene(
    layOutVoices(tracks, songDuration, title, artist, fonts),
    backgroundOffset,
  );
  const { scene } = styled;
  const syllables = scene.syllables.map((syllable): ProbeSyllable => {
    const line = scene.lines[syllable.line];
    return {
      id: (syllable.segment % ID_COUNT) + 1,
      countIn: syllable.kind === "countIn",
      shownFrom: roundToTimecode(line.shownFrom),
      shownUntil: roundToTimecode(line.shownUntil),
    };
  });
  const plain: StyledScene = {
    ...styled,
    scene: { ...scene, lines: scene.lines.map((line) => ({ ...line, fadeIn: 0, fadeOut: 0 })) },
    styles: styled.styles.map(withoutShadow),
    titleStyle: styled.titleStyle && withoutShadow(styled.titleStyle),
  };
  const reference = withoutOutlines(renderAssDocument(plain, fonts));
  const assTexts = styled.assTexts.map((text, i) => withIdColor(text, syllables[i]));
  const probe = withoutOutlines(renderAssDocument({ ...plain, assTexts }, fonts));
  const sprites = memoize((exitTime = 0) => spriteDocument(styled, fonts, exitTime));
  return { probe, reference, scene, syllables, sprites };
}

/**
 * Choose times so that each syllable is shown at one or more of them.
 * Picking a time just before the earliest end not yet covered needs the fewest renders.
 */
export function probeTimes(syllables: ProbeSyllable[]): number[] {
  const periods = new Map<string, [number, number]>();
  for (const { shownFrom, shownUntil } of syllables) {
    if (shownUntil > shownFrom) {
      periods.set(`${shownFrom}-${shownUntil}`, [shownFrom, shownUntil]);
    }
  }
  const times: number[] = [];
  let last = -Infinity;
  for (const [from, until] of [...periods.values()].sort((a, b) => a[1] - b[1])) {
    if (from <= last && last < until) {
      continue;
    }
    last = until - Math.min(0.02, (until - from) / 2);
    times.push(last);
  }
  return times;
}

/**
 * Get the bounds of each id's pixels in an unpremultiplied RGBA capture.
 * x0 and y0 are inclusive, and x1 and y1 are exclusive.
 *
 * Where the edges of two syllables overlap, their colors mix and may match a third syllable.
 * A mixed pixel always touches one of the two syllables.
 * So an id's pixels only count when they connect to a pixel that touches no other id.
 * An id without such a pixel has all of its pixels counted.
 */
export function idBoxes(data: Uint8ClampedArray, width: number): Map<number, Box> {
  // A margin of one pixel gives every pixel eight neighbors.
  const stride = width + 2;
  const height = data.length / 4 / width;
  const ids = new Uint16Array(stride * (height + 2));
  const inked: number[] = [];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] >= MIN_PROBE_ALPHA) {
      const pixel = i / 4;
      const at = (Math.floor(pixel / width) + 1) * stride + (pixel % width) + 1;
      ids[at] = decodeIdColor(data[i], data[i + 1], data[i + 2]);
      if (ids[at] !== 0) {
        inked.push(at);
      }
    }
  }
  const neighbors = [-stride - 1, -stride, -stride + 1, -1, 1, stride - 1, stride, stride + 1];
  const unmixed = inked.filter((at) =>
    neighbors.every((step) => ids[at + step] === 0 || ids[at + step] === ids[at]),
  );
  const unmixedIds = new Set(unmixed.map((at) => ids[at]));
  const pending = unmixed.concat(inked.filter((at) => !unmixedIds.has(ids[at])));

  const boxes = new Map<number, Box>();
  const counted = new Uint8Array(ids.length);
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (counted[at] === 1) {
      continue;
    }
    counted[at] = 1;
    const id = ids[at];
    const x = (at % stride) - 1;
    const y = Math.floor(at / stride) - 1;
    const box = boxes.get(id);
    if (box) {
      box.x0 = Math.min(box.x0, x);
      box.y0 = Math.min(box.y0, y);
      box.x1 = Math.max(box.x1, x + 1);
      box.y1 = Math.max(box.y1, y + 1);
    } else {
      boxes.set(id, { x0: x, y0: y, x1: x + 1, y1: y + 1 });
    }
    for (const step of neighbors) {
      if (ids[at + step] === id && counted[at + step] === 0) {
        pending.push(at + step);
      }
    }
  }
  return boxes;
}

/**
 * Count the pixels that only one of the two captures covers.
 * Count-in marks are skipped, because they are only opaque in the probe.
 */
export function coverageMismatch(
  probe: Uint8ClampedArray,
  reference: Uint8ClampedArray,
  isCountIn: (id: number) => boolean,
): { mismatched: number; inked: number } {
  let mismatched = 0;
  let inked = 0;
  for (let i = 0; i < probe.length; i += 4) {
    const inProbe = probe[i + 3] >= MIN_PROBE_ALPHA;
    const inReference = reference[i + 3] >= MIN_PROBE_ALPHA;
    if (inProbe || inReference) {
      inked++;
    }
    if (inProbe === inReference) {
      continue;
    }
    if (inProbe && isCountIn(decodeIdColor(probe[i], probe[i + 1], probe[i + 2]))) {
      continue;
    }
    mismatched++;
  }
  return { mismatched, inked };
}

/**
 * Convert a box from the pixels of a capture to script units.
 */
export function toScriptUnits(box: Box, captureWidth: number): Box {
  const scale = SUBTITLE_CANVAS.width / captureWidth;
  return { x0: box.x0 * scale, y0: box.y0 * scale, x1: box.x1 * scale, y1: box.y1 * scale };
}
