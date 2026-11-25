import { describe, expect, it } from "vitest";
import { default as BuefyColor } from "buefy/src/utils/color";
import { encodeSpriteColor, SPRITE_PARTS } from "@/lib/compositor/spriteColors";
import {
  createMultiVoiceAssFile,
  DEFAULT_KARAOKE_OPTIONS,
  HIGHLIGHT_MODES,
  KaraokeOptions,
} from "@/lib/timing";
import { TimedSegment } from "@/lib/timedSegments";
import { createLayoutProbe } from "./layoutProbe";

const SEGMENTS: TimedSegment[] = [
  { text: "Bra/", start: 4, end: 4.3 },
  { text: "zo_", start: 4.3, end: 4.8 },
  { text: "lum\n\n", start: 5, end: 5.6 },
  { text: "Tor_", start: 30, end: 30.4 },
  { text: "mel", start: 30.5, end: 31 },
];

const OPTIONS: KaraokeOptions = {
  ...DEFAULT_KARAOKE_OPTIONS,
  outlineWidth: 2,
  shadowX: 2,
  shadowY: 2,
  countInMode: "line",
  color: {
    ...DEFAULT_KARAOKE_OPTIONS.color,
    primary: BuefyColor.parse("#010203"),
    secondary: BuefyColor.parse("#040506"),
    outline: BuefyColor.parse("#070809"),
    shadow: BuefyColor.parse("#0a0b0c"),
  },
};

function documents(options: KaraokeOptions) {
  const tracks = [{ voice: "", segments: SEGMENTS, options }];
  return {
    subtitles: createMultiVoiceAssFile(tracks, 40, "Title", "Artist"),
    ...createLayoutProbe(tracks, 40, "Title", "Artist")!,
  };
}

const withoutColors = (ass: string) =>
  ass
    .replace(/\\[1-4]c&H[0-9A-F]{6}&/g, "")
    .replace(/\\t\(\d+,\d+,\)/g, "")
    .replace(/\{\}/g, "");

describe("spriteDocument", () => {
  it.each(HIGHLIGHT_MODES)(
    "only changes the colors of the subtitles, with the %s highlight",
    (mode) => {
      const { subtitles, sprites } = documents({ ...OPTIONS, highlightMode: mode });

      expect(withoutColors(sprites().ass)).toBe(withoutColors(subtitles));
    },
  );

  it("gives every part of every syllable its own color", () => {
    const { scene, sprites } = documents({ ...OPTIONS, titleSeparatorThickness: 2 });
    const { ass } = sprites();

    expect(new Set(scene.syllables.map(({ kind }) => kind))).toEqual(
      new Set(["title", "sung", "countIn", "bar"]),
    );
    scene.syllables.forEach((_, syllable) => {
      SPRITE_PARTS.forEach((_, part) => {
        const [red, green, blue] = [16, 8, 0].map((shift) =>
          ((encodeSpriteColor(syllable, part) >> shift) & 0xff)
            .toString(16)
            .padStart(2, "0")
            .toUpperCase(),
        );
        expect(ass).toContain(`\\${part + 1}c&H${blue}${green}${red}&`);
      });
    });
  });

  describe("with an exit time", () => {
    const EXIT_TIME = 2;
    const seconds = (time: string) =>
      time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);

    /**
     * Get the normal events and the leaving ones, in the same order.
     */
    function exitEvents(options: KaraokeOptions) {
      const { scene, sprites } = documents(options);
      const events = [
        ...sprites(EXIT_TIME).ass.matchAll(
          /^Dialogue: (\d+),([^,]+),([^,]+),(?:[^,]*,){4}(\d*),[^,]*,(.*)$/gm,
        ),
      ].map(([, layer, start, end, top, text]) => ({
        layer: Number(layer),
        start: seconds(start),
        end: seconds(end),
        top,
        text,
      }));
      return {
        scene,
        shown: events.filter(({ layer }) => layer === 0),
        leaving: events.filter(({ layer }) => layer > 0),
      };
    }

    it("draws each line again from when its fade-out would start, for the exit time", () => {
      const { scene, shown, leaving } = exitEvents(OPTIONS);

      expect(scene.lines.some(({ fadeOut }) => fadeOut > 0)).toBe(true);
      expect(leaving).toHaveLength(shown.length);
      shown.forEach((event, i) => {
        expect(leaving[i].start).toBe(event.end);
        expect(leaving[i].end).toBeCloseTo(event.end + EXIT_TIME, 1);
        expect(leaving[i].top).toBe(event.top);
        expect(event.text).not.toMatch(/\\fad\(\d+,[1-9]/);
        expect(leaving[i].text).not.toMatch(/\\fad|\\k/);
      });
    });

    it("gives each leaving line a layer of its own", () => {
      const { scene, leaving } = exitEvents(OPTIONS);

      expect(new Set(leaving.map(({ layer }) => layer)).size).toBe(scene.lines.length);
    });

    it("draws the leaving lines in the colors that they had", () => {
      const colorOf = (options: KaraokeOptions, kind: string) => {
        const { scene, leaving } = exitEvents(options);
        const syllable = scene.syllables.findIndex((s) => s.kind === kind);
        const primary = (part: number) => {
          const id = encodeSpriteColor(syllable, part, true);
          const [red, green, blue] = [16, 8, 0].map((shift) =>
            ((id >> shift) & 0xff).toString(16).padStart(2, "0").toUpperCase(),
          );
          return `\\1c&H${blue}${green}${red}&`;
        };
        const ass = leaving.map(({ text }) => text).join("\n");
        return SPRITE_PARTS.filter((_, part) => ass.includes(primary(part)));
      };

      expect(colorOf(OPTIONS, "sung")).toEqual(["sung"]);
      expect(colorOf(OPTIONS, "title")).toEqual(["sung"]);
      expect(colorOf({ ...OPTIONS, highlightMode: "none" }, "sung")).toEqual(["unsung"]);
    });
  });

  it("lists the original colors, including the title's and the artist's", () => {
    const { scene, sprites } = documents({
      ...OPTIONS,
      titleStyle: { primary: BuefyColor.parse("#c86432") },
      artistStyle: { primary: BuefyColor.parse("#3264c8") },
    });
    const { colors } = sprites();
    const of = (kind: string, text?: string) => {
      const syllable = scene.syllables.findIndex(
        (s) => s.kind === kind && (text === undefined || s.text === text),
      );
      return colors.slice(syllable * 4, syllable * 4 + 4);
    };

    expect(of("sung")).toEqual([0x010203, 0x040506, 0x070809, 0x0a0b0c]);
    expect(of("title", "Title")).toEqual([0xc86432, 0x040506, 0x070809, 0x0a0b0c]);
    expect(of("title", "Artist")).toEqual([0x3264c8, 0x040506, 0x070809, 0x0a0b0c]);
  });
});
