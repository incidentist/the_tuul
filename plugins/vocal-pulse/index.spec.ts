import { describe, expect, it } from "vitest";
import {
  Box,
  FeatureTrack,
  Layout,
  resolveOptions,
  Scene,
  SceneLine,
  SceneSyllable,
} from "@/lib/effects";
import pulse, { loudnessSpan, syllablePulses } from "./index";

/**
 * Create a scene of one line. Each syllable is sung from 1 to 2 unless it has other times.
 */
function scene(
  syllables: [Partial<SceneSyllable>, Box | null][],
  line: Partial<SceneLine> = {},
): [Scene, Layout] {
  return [
    {
      canvas: { width: 512, height: 288 },
      timeMap: { songDelay: 0, backgroundOffset: 0 },
      voices: [{ name: "" }],
      screens: [{ kind: "lyrics", voice: 0, start: 0, end: 30, lane: null }],
      lines: [
        {
          voice: 0,
          screen: 0,
          shownFrom: 0,
          shownUntil: 30,
          fadeIn: 0,
          fadeOut: 0,
          rows: [],
          ...line,
        },
      ],
      syllables: syllables.map(([syllable], i) => ({
        segment: i,
        kind: "sung",
        text: "la",
        start: 1,
        end: 2,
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

/**
 * Create a loudness track at 10 frames a second. The function gives the value at each time.
 */
const levelTrack = (at: (t: number) => number, seconds = 5): FeatureTrack => ({
  kind: "loudness",
  source: "vocals",
  rate: 10,
  width: 1,
  start: 0,
  data: Float32Array.from({ length: seconds * 10 }, (_, i) => at(i / 10)),
});

// Silent until 1.5, then at the track's loudest.
const LEVEL = levelTrack((t) => (t < 1.5 ? 0 : 1));

const BOX = { x0: 10, y0: 40, x1: 30, y1: 60 };

/**
 * Get the circles that the effect draws at a time, with their radius and opacity rounded.
 */
function circlesAt(
  [s, layout]: [Scene, Layout],
  t: number,
  level: FeatureTrack | null = LEVEL,
  options = {},
) {
  const prepared = pulse.prepare({
    scene: s,
    layout,
    options: resolveOptions(pulse.options, options),
    features: { level },
  });
  const output = pulse.frame(t, prepared);
  expect(output.overlay).toBeUndefined();
  return (output.underlay ?? []).map(({ key, x, y, radius, opacity }) => ({
    key,
    x,
    y,
    radius: Math.round(radius * 100) / 100,
    opacity: Math.round(opacity * 100) / 100,
  }));
}

describe("syllablePulses", () => {
  it("centers each circle on its syllable's ink and in the middle of its row's ink", () => {
    const [s, layout] = scene([
      [{}, BOX],
      [{}, { x0: 40, y0: 44, x1: 50, y1: 56 }],
      [{ kind: "countIn" }, { x0: 60, y0: 40, x1: 66, y1: 46 }],
      [{}, null],
      [{ row: 1 }, { x0: 10, y0: 80, x1: 20, y1: 96 }],
    ]);

    expect(syllablePulses(s, layout).map(({ key, x, y, height }) => [key, x, y, height])).toEqual([
      ["0", 20, 50, 20],
      ["1", 45, 50, 20],
      ["4", 15, 88, 16],
    ]);
  });
});

describe("the effect", () => {
  it("swells with the loudness while the syllable is sung", () => {
    const [quiet] = circlesAt(scene([[{}, BOX]]), 1.2);
    const [loud] = circlesAt(scene([[{}, BOX]]), 1.8);

    expect(quiet).toEqual({ key: "0", x: 20, y: 50, radius: 7, opacity: 0.6 });
    expect(loud.radius).toBe(16);
  });

  it("fades in as the syllable starts, and out at its last size once it has ended", () => {
    const placed = scene([[{}, BOX]]);

    expect(circlesAt(placed, 0.99)).toEqual([]);
    expect(circlesAt(placed, 1)[0].opacity).toBe(0);
    expect(circlesAt(placed, 1.025)[0].opacity).toBe(0.3);
    expect(circlesAt(placed, 2.15)[0]).toMatchObject({ radius: 16, opacity: 0.3 });
    expect(circlesAt(placed, 2.31)).toEqual([]);
  });

  it("fades with its line, and disappears along with it", () => {
    const placed = scene([[{}, BOX]], { shownUntil: 1.5, fadeOut: 0.5 });

    expect(circlesAt(placed, 1.25)[0].opacity).toBe(0.3);
    expect(circlesAt(placed, 1.5)[0].opacity).toBe(0);
    expect(circlesAt(placed, 1.51)).toEqual([]);
  });

  it("has a steady size while the loudness isn't available, scaled by the size option", () => {
    expect(circlesAt(scene([[{}, BOX]]), 1.5, null)[0].radius).toBe(11.5);
    expect(circlesAt(scene([[{}, BOX]]), 1.5, null, { size: 2 })[0].radius).toBe(23);
  });

  it("uses the whole range of sizes for the song's singing", () => {
    // The singing only moves between 0.7 and 0.9 of the track's scale.
    const level = levelTrack((t) => (t >= 1 && t < 2 ? 0.7 : t >= 3 && t < 4 ? 0.9 : 0));
    const placed = scene([
      [{}, BOX],
      [{ start: 3, end: 4 }, BOX],
    ]);

    expect(circlesAt(placed, 1.5, level)).toEqual([
      expect.objectContaining({ key: "0", radius: 7 }),
    ]);
    expect(circlesAt(placed, 3.5, level)).toEqual([
      expect.objectContaining({ key: "1", radius: 16 }),
    ]);
  });
});

describe("loudnessSpan", () => {
  it("leaves out the quietest tenth of the sung frames and the loudest twentieth", () => {
    const [s, layout] = scene([[{ start: 0, end: 4 }, BOX]]);
    // The level rises from 0.5 to 0.89 over the 40 frames of the syllable.
    const level = levelTrack((t) => 0.5 + t / 10);
    const span = loudnessSpan(level, syllablePulses(s, layout))!;

    expect(span.quiet).toBeCloseTo(0.54);
    expect(span.loud).toBeCloseTo(0.87);
  });

  it("ignores silent frames, such as those of the lead vocals while a choir sings", () => {
    const [s, layout] = scene([
      [{ start: 0, end: 2 }, BOX],
      [{ start: 2, end: 4 }, BOX],
    ]);
    // The first syllable is silent, and the second rises from 0.5 to 0.88.
    const level = levelTrack((t) => (t < 2 ? 0.01 : 0.5 + (t - 2) / 5));
    const span = loudnessSpan(level, syllablePulses(s, layout))!;

    expect(span.quiet).toBeCloseTo(0.54);
    expect(span.loud).toBeCloseTo(0.86);
    expect(
      loudnessSpan(
        levelTrack(() => 0.01),
        syllablePulses(s, layout),
      ),
    ).toBeNull();
  });

  it("returns null when the singing has a constant loudness", () => {
    const [s, layout] = scene([[{}, BOX]]);

    expect(
      loudnessSpan(
        levelTrack(() => 0.8),
        syllablePulses(s, layout),
      ),
    ).toBeNull();
    expect(
      circlesAt(
        [s, layout],
        1.5,
        levelTrack(() => 0.8),
      )[0].radius,
    ).toBe(14.2);
  });
});
