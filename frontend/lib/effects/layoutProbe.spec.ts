import { describe, expect, it } from "vitest";
import { createMultiVoiceAssFile, DEFAULT_KARAOKE_OPTIONS, KaraokeOptions } from "@/lib/timing";
import { TimedSegment } from "@/lib/timedSegments";
import {
  coverageMismatch,
  createLayoutProbe,
  decodeIdColor,
  encodeIdColor,
  idBoxes,
  probeTimes,
} from "./layoutProbe";

const SEGMENTS: TimedSegment[] = [
  { text: "Bra/", start: 4, end: 4.3 },
  { text: "zo_", start: 4.3, end: 4.8 },
  { text: "lum\n", start: 5, end: 5.6 },
  { text: "Ve/", start: 6, end: 6.2 },
  { text: "nit\n\n", start: 6.2, end: 7 },
  { text: "Tor_", start: 12, end: 12.4 },
  { text: "mel", start: 12.5, end: 13 },
];

const OPTIONS: KaraokeOptions = {
  ...DEFAULT_KARAOKE_OPTIONS,
  outlineWidth: 2,
  shadowX: 2,
  shadowY: 2,
  color: { ...DEFAULT_KARAOKE_OPTIONS.color, shadow: DEFAULT_KARAOKE_OPTIONS.color.outline },
};

function probe(options: KaraokeOptions = OPTIONS) {
  return createLayoutProbe([{ voice: "", segments: SEGMENTS, options }], 20, "Title", "Artist")!;
}

const dialogues = (ass: string) => ass.split("\n").filter((row) => row.startsWith("Dialogue:"));

describe("probe ids", () => {
  it("can be decoded from their colors, even slightly off", () => {
    for (let id = 1; id < 16 ** 3; id++) {
      const [red, green, blue] = encodeIdColor(id);
      expect(decodeIdColor(red, green, blue)).toBe(id);
      expect(decodeIdColor(Math.max(0, red - 8), Math.min(255, green + 8), blue)).toBe(id);
    }
  });
});

describe("createLayoutProbe", () => {
  it("keeps the real document's events, without fades, outlines or shadows", () => {
    const { probe: probeAss, reference } = probe();

    expect(dialogues(probeAss)).toHaveLength(dialogues(reference).length);
    for (const ass of [probeAss, reference]) {
      expect(ass).not.toMatch(/\\fad|\\xshad|\\yshad/);
      for (const style of ass.split("\n").filter((row) => row.startsWith("Style:"))) {
        expect(style).toMatch(/&HFF000000,&HFF000000,/);
      }
    }
  });

  it("only colors the segments in the probe", () => {
    const { probe: probeAss, reference, syllables } = probe();
    const tags = probeAss.match(/\\1c&H[0-9A-F]{6}&\\2c/g) ?? [];

    expect(tags).toHaveLength(new Set(syllables.map((s) => s.id)).size);
    expect(reference).not.toContain("\\1c");
  });

  it("draws the same events as the subtitles, except for fades and shadows", () => {
    const tracks = [{ voice: "", segments: SEGMENTS, options: OPTIONS }];
    const subtitles = createMultiVoiceAssFile(tracks, 20, "Title", "Artist");
    const plain = dialogues(subtitles).map((row) => row.replace(/\{\\(fad|xshad)[^}]*\}/g, ""));

    expect(subtitles).toMatch(/\\fad\(/);
    expect(subtitles).toMatch(/\\xshad2/);
    expect(dialogues(probe().reference)).toEqual(plain);
  });

  it("lists when each sung segment is shown", () => {
    const { scene, syllables } = probe();
    const sung = scene.syllables.flatMap((s, i) =>
      s.kind === "sung" ? [{ ...s, ...syllables[i] }] : [],
    );

    expect(sung.map((s) => s.text.trim())).toEqual(["Bra", "zo", "lum", "Ve", "nit", "Tor", "mel"]);
    for (const syllable of sung) {
      expect(syllable.shownFrom).toBeLessThanOrEqual(syllable.start);
      expect(syllable.shownUntil).toBeGreaterThanOrEqual(syllable.end);
    }
  });

  it("makes count-in marks opaque, overriding their own alpha", () => {
    const { probe: probeAss, syllables } = probe({ ...OPTIONS, countInMode: "line" });

    expect(syllables.some((s) => s.countIn)).toBe(true);
    expect(probeAss).toMatch(
      /\\alpha&H[0-9A-F]{2}&\}(\{[^}]*\})*\{\\1c&H[0-9A-F]{6}&\\2c&H[0-9A-F]{6}&\\1a&H00&/,
    );
  });
});

describe("probeTimes", () => {
  it("shows every syllable at least once", () => {
    const { syllables } = probe();
    const times = probeTimes(syllables);

    for (const { shownFrom, shownUntil } of syllables) {
      expect(times.some((t) => shownFrom <= t && t < shownUntil)).toBe(true);
    }
    expect(times.length).toBeLessThan(syllables.length);
  });
});

describe("idBoxes", () => {
  /**
   * Create a capture from rows of pixels. A pixel is an id, a color, or a dot if it is transparent.
   */
  function capture(legend: Record<string, number | number[]>, ...rows: string[]) {
    const pixels = rows.flatMap((row) =>
      [...row].flatMap((key) => {
        const given = legend[key];
        return given === undefined
          ? [0, 0, 0, 0]
          : typeof given === "number"
            ? [...encodeIdColor(given), 255]
            : given;
      }),
    );
    return idBoxes(new Uint8ClampedArray(pixels), rows[0].length);
  }

  it("bounds each id's pixels and skips faint ones", () => {
    const legend = { a: 7, b: [...encodeIdColor(7), 128], c: [...encodeIdColor(9), 10] };

    expect(capture(legend, ".a..", "...c", "..b.")).toEqual(
      new Map([[7, { x0: 1, y0: 0, x1: 3, y1: 3 }]]),
    );
  });

  it("skips the pixels where two syllables mix into the color of a third one", () => {
    const [left, right] = [encodeIdColor(15), encodeIdColor(16)];
    const mixed = [...left.map((channel, i) => Math.round((channel + right[i]) / 2)), 255];
    const third = decodeIdColor(mixed[0], mixed[1], mixed[2]);
    const boxes = capture(
      { a: 15, b: 16, m: mixed, c: third },
      "aaambbb.....",
      "aaambbb..cc.",
      "aaambbb..cc.",
    );

    expect([15, 16]).not.toContain(third);
    expect(boxes).toEqual(
      new Map([
        [15, { x0: 0, y0: 0, x1: 3, y1: 3 }],
        [16, { x0: 4, y0: 0, x1: 7, y1: 3 }],
        [third, { x0: 9, y0: 1, x1: 11, y1: 3 }],
      ]),
    );
  });

  it("keeps the pixels of a syllable that touch another one", () => {
    const boxes = capture({ a: 5, b: 6, c: 8 }, "aaab.", "aaabb", "aacbb");

    expect(boxes.get(5)).toEqual({ x0: 0, y0: 0, x1: 3, y1: 3 });
    expect(boxes.get(6)).toEqual({ x0: 3, y0: 0, x1: 5, y1: 3 });
    // Every pixel of this syllable touches another one.
    expect(boxes.get(8)).toEqual({ x0: 2, y0: 2, x1: 3, y1: 3 });
  });
});

describe("coverageMismatch", () => {
  it("counts pixels covered in one capture only, except count-in marks", () => {
    const pixel = (id: number, alpha: number) => [...encodeIdColor(id), alpha];
    const probeData = new Uint8ClampedArray([...pixel(1, 255), ...pixel(2, 255), ...pixel(3, 0)]);
    const reference = new Uint8ClampedArray([...pixel(1, 255), ...pixel(2, 0), ...pixel(3, 255)]);

    expect(coverageMismatch(probeData, reference, (id) => id === 2)).toEqual({
      mismatched: 1,
      inked: 3,
    });
  });
});
