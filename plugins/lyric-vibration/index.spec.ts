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
import vibration, { tremor, vibratingUnits } from "./index";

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

// "lala la" from 1 to 4, with the first word in two syllables, then a line from 6 to 7.
const LYRICS = scene([
  [{ text: "la" }, box(200, 220)],
  [{}, box(220, 240, 44, 60)],
  [{}, box(250, 290, 40, 64)],
  [{ line: 1, start: 6, end: 7 }, box(200, 220)],
]);

const voiceTrack = (at: (t: number) => number): FeatureTrack => ({
  kind: "noisiness",
  source: "vocals",
  rate: 10,
  width: 1,
  start: 0,
  data: Float32Array.from({ length: 200 }, (_, i) => at(i / 10)),
});

// The first line is screamed, and the second sung.
const VOICE = voiceTrack((t) => (t < 5 ? 0.55 : 0.1));

function spritesAt(t: number, options = {}, voice: FeatureTrack | null = VOICE) {
  const [s, layout] = LYRICS;
  const prepared = vibration.prepare({
    scene: s,
    layout,
    options: resolveOptions(vibration.options, options),
    features: { voice },
  });
  const { sprites = [] } = vibration.frame(t, prepared);
  return Object.fromEntries(sprites.map((sprite) => [sprite.syllable, sprite])) as Record<
    number,
    Sprite
  >;
}

/**
 * Get the furthest that a syllable moves in the second after `from`.
 */
function reach(syllable: number, from: number, options = {}, voice = VOICE) {
  const distances = Array.from({ length: 100 }, (_, i) => {
    const { dx = 0, dy = 0 } = spritesAt(from + i / 100, options, voice)[syllable] ?? {};
    return Math.max(Math.abs(dx), Math.abs(dy));
  });
  return Math.max(...distances);
}

describe("Lyric Vibration", () => {
  it("moves a line whose voice is noisier than the threshold, while it is sung", () => {
    expect(Object.keys(spritesAt(0.9))).toEqual([]);
    expect(Object.keys(spritesAt(1.01))).toEqual(["0", "1", "2"]);
    expect(Object.keys(spritesAt(3.99))).toEqual(["0", "1", "2"]);
    expect(Object.keys(spritesAt(4))).toEqual([]);
  });

  it("keeps the other lines still, and every line when there is no track", () => {
    expect(spritesAt(6.5)).toEqual({});
    expect(spritesAt(1.5, { noisiness: 0.6 })).toEqual({});
    expect(spritesAt(1.5, {}, null)).toEqual({});
  });

  it("moves further on a noisier line and at a higher intensity", () => {
    // A third and two thirds of the way from the threshold to the noisiest.
    const mild = reach(
      0,
      1.5,
      { noisiness: 0.35 },
      voiceTrack(() => 0.45),
    );
    const harsh = reach(
      0,
      1.5,
      { noisiness: 0.35 },
      voiceTrack(() => 0.55),
    );

    expect(harsh).toBeCloseTo(2 * mild, 5);
    expect(reach(0, 1.5, { intensity: 2 })).toBeCloseTo(2 * reach(0, 1.5), 6);
  });

  it("moves by up to a tenth of the row's height at an intensity of 1", () => {
    const furthest = reach(
      0,
      1.5,
      {},
      voiceTrack(() => 0.9),
    );

    expect(furthest).toBeGreaterThan(1.8);
    expect(furthest).toBeLessThanOrEqual(2.4);
  });

  it("vibrates a whole line equally, despite consonants and breaths", () => {
    const sung = voiceTrack((t) => (t > 2.4 && t < 2.8 ? 0.9 : 0.1));
    const screamed = voiceTrack((t) => (t > 2.4 && t < 2.8 ? 0.1 : 0.55));

    expect(spritesAt(2.6, {}, sung)).toEqual({});
    expect(spritesAt(2.6, {}, screamed)).toEqual(spritesAt(2.6));
  });

  it("moves each word as one, differently from the other words", () => {
    const sprites = spritesAt(1.53);

    expect(sprites[1]).toEqual({ ...sprites[0], syllable: 1 });
    expect(sprites[2].dx).not.toBeCloseTo(sprites[0].dx!, 3);
  });

  it("can move each syllable separately", () => {
    const sprites = spritesAt(1.53, { unit: "syllable" });

    expect(sprites[1].dx).not.toBeCloseTo(sprites[0].dx!, 3);
  });

  it("only translates, and draws the same frame at the same time", () => {
    const sprites = spritesAt(1.53);

    expect(Object.keys(sprites[0]).sort()).toEqual(["dx", "dy", "syllable"]);
    expect(spritesAt(1.53)).toEqual(sprites);
  });
});

describe("vibratingUnits", () => {
  it("leaves out the count-in marks, the title and the instrumental bar", () => {
    const others = scene([
      [{ kind: "countIn" }, box(10, 20)],
      [{ kind: "title" }, box(30, 40)],
      [{ kind: "bar" }, box(50, 60)],
    ]);

    expect(vibratingUnits(...others, "word", VOICE)).toEqual([]);
  });

  it("measures the noisiness of the sung syllables, not of the pauses in the line", () => {
    const paused = scene([
      [{ start: 1, end: 1.5 }, box(10, 20)],
      [{ start: 4, end: 4.5 }, box(30, 40)],
    ]);
    const voice = voiceTrack((t) => (t < 1.5 || t >= 4 ? 0.55 : 0));

    for (const { noisiness, from, until } of vibratingUnits(...paused, "word", voice)) {
      expect(noisiness).toBeCloseTo(0.55);
      expect([from, until]).toEqual([1, 4.5]);
    }
  });
});

describe("tremor", () => {
  it("moves smoothly between -1 and 1, and far in both directions", () => {
    const values = Array.from({ length: 5000 }, (_, i) => tremor(i / 1000, 4));

    expect(Math.max(...values)).toBeLessThanOrEqual(1);
    expect(Math.min(...values)).toBeGreaterThanOrEqual(-1);
    expect(Math.max(...values)).toBeGreaterThan(0.8);
    expect(Math.min(...values)).toBeLessThan(-0.8);
    values.slice(1).forEach((value, i) => {
      expect(Math.abs(value - values[i])).toBeLessThan(0.1);
    });
  });
});
