import { describe, expect, it } from "vitest";
import { Box, Layout, resolveOptions, Scene, SceneSyllable, Sprite } from "@/lib/effects";
import pop, { pops, popStrength } from "./index";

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

const PEAK = 0.08;

/**
 * Get the sprite of each syllable at a time, by syllable index.
 */
function spritesAt([s, layout]: [Scene, Layout], t: number, options = {}): Record<number, Sprite> {
  const prepared = pop.prepare({
    scene: s,
    layout,
    options: resolveOptions(pop.options, options),
    features: {},
  });
  const { sprites = [] } = pop.frame(t, prepared);
  return Object.fromEntries(sprites.map((sprite) => [sprite.syllable, sprite]));
}

describe("Syllable Pop", () => {
  it("doesn't change the text before or after it is sung", () => {
    expect(spritesAt(ROW, 1)).toEqual({});
    expect(spritesAt(ROW, 4)).toEqual({});
  });

  it("grows and raises the syllable alone, around the middle of its row", () => {
    const sprites = spritesAt(ROW, 1 + PEAK, { size: 1.4, height: 5 });

    expect(Object.keys(sprites)).toEqual(["0"]);
    expect(sprites[0].scale).toBeCloseTo(1.4);
    expect(sprites[0].dy).toBeCloseTo(-5);
    expect(sprites[0].pivot).toEqual({ x: 210, y: 52 });
  });

  it("settles back by the end of the syllable, however long it is", () => {
    const held = (seconds: number) => {
      const row = scene([[{ start: 1, end: 1 + seconds }, box(200, 220)]]);
      return (t: number) => spritesAt(row, t)[0]?.scale ?? 1;
    };
    // Halfway from the peak to the end, it has shrunk by half.
    const middle = (seconds: number) => 1 + (PEAK + seconds) / 2;

    expect(held(0.6)(middle(0.6))).toBeCloseTo(1.1);
    expect(held(4)(middle(4))).toBeCloseTo(1.1);
    expect(held(4)(4.9)).toBeGreaterThan(1);
    expect(held(4)(5)).toBe(1);
  });

  it("gives a very short syllable enough time to settle back", () => {
    const short = scene([[{ start: 1, end: 1.05 }, box(200, 220)]]);

    expect(spritesAt(short, 1 + PEAK)[0].scale).toBeCloseTo(1.2);
    expect(spritesAt(short, 1.2)[0].scale).toBeGreaterThan(1);
  });

  it("pops a word as one, from its first syllable's start to its last one's end", () => {
    const sprites = spritesAt(ROW, 1 + PEAK, { unit: "word" });

    expect(Object.keys(sprites)).toEqual(["0", "1"]);
    expect(sprites[1]).toEqual({ ...sprites[0], syllable: 1 });
    expect(sprites[0].pivot).toEqual({ x: 220, y: 52 });
    expect(spritesAt(ROW, 2.9, { unit: "word" })[0].scale).toBeGreaterThan(1);
  });

  it("only jumps at a size of 1, and only grows at a height of 0", () => {
    const jumping = spritesAt(ROW, 1 + PEAK, { size: 1 })[0];
    const growing = spritesAt(ROW, 1 + PEAK, { height: 0 })[0];

    expect([jumping.scale, jumping.dy]).toEqual([1, -3]);
    expect(growing.scale).toBeCloseTo(1.2);
    expect(growing.dy).toBeCloseTo(0);
  });

  it("tints the letters, and the tint fades as they shrink", () => {
    const fillAt = (t: number) => spritesAt(ROW, t, { flash: "#00ff00" })[0].fill!;

    expect(fillAt(1 + PEAK).color).toBe("#00ff00");
    expect(fillAt(1 + PEAK).amount).toBeCloseTo(1);
    // Halfway from the peak to the end.
    expect(fillAt(1 + (PEAK + 1) / 2).amount).toBeCloseTo(0.5);
  });

  it("draws a pop over unchanged text and over the previous pop", () => {
    const overlapping = scene([
      [{ start: 1, end: 1.05 }, box(200, 220)],
      [{ start: 1.05, end: 2 }, box(220, 240)],
    ]);
    const sprites = spritesAt(overlapping, 1.1);

    expect(sprites[0].order).toBeGreaterThan(0);
    expect(sprites[1].order).toBeGreaterThan(sprites[0].order!);
  });

  it("doesn't flash when the option is off", () => {
    const sprites = spritesAt(ROW, 1 + PEAK, { flashes: false });

    expect(sprites[0].scale).toBeCloseTo(1.2);
    expect(sprites[0]).not.toHaveProperty("fill");
  });

  it("doesn't pop the count-in marks, the title or the instrumental bar", () => {
    const others = scene([
      [{ kind: "countIn" }, box(10, 20)],
      [{ kind: "title", line: 1 }, box(30, 40)],
      [{ kind: "bar", line: 2 }, box(50, 60)],
    ]);

    expect(pops(...others, "syllable")).toEqual([]);
  });
});

describe("popStrength", () => {
  it("rises quickly, falls over the given time, and never jumps", () => {
    const values = Array.from({ length: 700 }, (_, i) => popStrength(i / 1000, 0.5));

    expect(values[0]).toBe(0);
    expect(values[579]).toBeGreaterThan(0);
    expect(values[580]).toBe(0);
    expect(values.indexOf(Math.max(...values))).toBe(PEAK * 1000);
    values.slice(1).forEach((value, i) => {
      expect(Math.abs(value - values[i])).toBeLessThan(0.03);
    });
  });
});
