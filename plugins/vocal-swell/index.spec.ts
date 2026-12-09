import { describe, expect, it } from "vitest";
import {
  Box,
  FeatureTrack,
  Layout,
  resolveOptions,
  Scene,
  SceneSyllable,
  Sprite,
} from "@/lib/effects";
import swell, { rowSprites, swellingRows } from "./index";

/**
 * Create a scene of one row. Each syllable lasts for a second unless it has other times.
 */
function scene(syllables: [Partial<SceneSyllable>, Box | null][]): [Scene, Layout] {
  return [
    {
      canvas: { width: 512, height: 288 },
      timeMap: { songDelay: 0, backgroundOffset: 0 },
      voices: [{ name: "" }],
      screens: [{ kind: "lyrics", voice: 0, start: 0, end: 30, lane: null }],
      lines: [],
      syllables: syllables.map(([syllable], i) => ({
        segment: i,
        kind: "sung",
        text: "la ",
        start: 1 + i,
        end: 2 + i,
        voice: 0,
        screen: 0,
        line: 0,
        row: 0,
        ...syllable,
      })),
    },
    { boxes: syllables.map(([, box]) => box) },
  ];
}

const box = (x0: number, x1: number, y0 = 40, y1 = 60): Box => ({ x0, y0, x1, y1 });

// "lala la", with the first word in two syllables.
const ROW = scene([
  [{ text: "la" }, box(200, 220)],
  [{}, box(220, 240, 44, 60)],
  [{}, box(250, 290, 40, 64)],
]);

const levelTrack = (at: (t: number) => number): FeatureTrack => ({
  kind: "loudness",
  source: "vocals",
  rate: 10,
  width: 1,
  start: 0,
  data: Float32Array.from({ length: 60 }, (_, i) => at(i / 10)),
});

/**
 * Get the sprite of each syllable at a time, by syllable index.
 */
function spritesAt(
  [s, layout]: [Scene, Layout],
  t: number,
  options = {},
  level: FeatureTrack | null = null,
): Record<number, Sprite> {
  const prepared = swell.prepare({
    scene: s,
    layout,
    options: resolveOptions(swell.options, options),
    features: { level },
  });
  const { sprites = [] } = swell.frame(t, prepared);
  return Object.fromEntries(sprites.map((sprite) => [sprite.syllable, sprite]));
}

describe("Vocal Swell", () => {
  it("doesn't change the text while nothing is sung", () => {
    expect(spritesAt(ROW, 0.5)).toEqual({});
    expect(spritesAt(ROW, 4.3)).toEqual({});
  });

  it("swells a word as one, around the middle of its row", () => {
    const sprites = spritesAt(ROW, 1.5);

    expect(sprites[0].scale).toBeGreaterThan(1);
    expect(sprites[1]).toEqual({ ...sprites[0], syllable: 1 });
    expect(sprites[0].pivot).toEqual({ x: 220, y: 52 });
    expect(sprites[2].scale).toBe(1);
  });

  it("can swell a single syllable", () => {
    const sprites = spritesAt(ROW, 1.5, { unit: "syllable" });

    expect(sprites[0].scale).toBeGreaterThan(1);
    expect(sprites[1].scale).toBe(1);
  });

  it("follows the loudness, up to the size option", () => {
    const level = levelTrack((t) => (t < 1.5 ? 0.3 : 1));
    const quiet = spritesAt(ROW, 1.3, { size: 1.4 }, level)[0].scale!;
    const loud = spritesAt(ROW, 2.5, { size: 1.4 }, level)[0].scale!;

    expect(quiet).toBeCloseTo(1.1, 2);
    expect(loud).toBeCloseTo(1.4, 2);
  });

  it("rises before the word starts and falls after it ends, without a jump", () => {
    const scales = Array.from(
      { length: 400 },
      (_, i) =>
        spritesAt(
          ROW,
          0.8 + i / 100,
          {},
          levelTrack(() => 0.8),
        )[2]?.scale ?? 1,
    );

    expect(scales[0]).toBe(1);
    expect(scales.at(-1)).toBe(1);
    scales.slice(1).forEach((scale, i) => {
      expect(Math.abs(scale - scales[i])).toBeLessThan(0.04);
    });
  });

  it("doesn't swell the count-in marks, the title or the instrumental bar", () => {
    const others = scene([
      [{ kind: "countIn" }, box(10, 20)],
      [{ kind: "title", line: 1 }, box(30, 40)],
      [{ kind: "bar", line: 2 }, box(50, 60)],
    ]);

    expect(spritesAt(others, 1.5)).toEqual({});
    expect(spritesAt(others, 2.5)).toEqual({});
    expect(spritesAt(others, 3.5)).toEqual({});
  });
});

describe("swellingRows", () => {
  it("moves a row's count-in marks to make room for its words", () => {
    const marked = scene([
      [{ kind: "countIn" }, box(180, 190)],
      [{}, box(200, 240)],
    ]);
    const [row] = swellingRows(...marked, "word");

    expect(row.parts.map(({ syllables, sung }) => [syllables, sung])).toEqual([
      [[0], false],
      [[1], true],
    ]);
  });
});

describe("rowSprites", () => {
  const [row] = swellingRows(...ROW, "word");
  const edges = (sprites: Sprite[]) =>
    [0, 2].map((syllable) => {
      const part = row.parts.find(({ syllables }) => syllables.includes(syllable))!;
      const { scale = 1, dx = 0 } = sprites.find((sprite) => sprite.syllable === syllable)!;
      const middle = (part.x0 + part.x1) / 2 + dx;
      const half = ((part.x1 - part.x0) / 2) * scale;
      return [middle - half, middle + half];
    });

  it("keeps the gaps between the words, and the row's middle", () => {
    const [[left, gapStart], [gapEnd, right]] = edges(rowSprites(row, [0.5, 0.25]));

    expect(gapEnd - gapStart).toBeCloseTo(10);
    expect((left + right) / 2).toBeCloseTo((200 + 290) / 2);
  });

  it("lets the words overlap rather than push the row off the canvas", () => {
    const [[left], [, right]] = edges(rowSprites({ ...row, room: 0 }, [0.5, 0]));

    expect(left).toBeCloseTo(190);
    expect(right).toBeCloseTo(290);
  });

  it("changes nothing when nothing grows", () => {
    expect(rowSprites(row, [0, 0])).toEqual([]);
  });
});
