import { describe, expect, it } from "vitest";
import {
  documentLines,
  lineAt,
  lineHeads,
  PreviewTimes,
  previewDuration,
  previewTimes,
  withStandInTimings,
} from "./lyricsPreview";
import { fromLyric, TimedSegment } from "./timedSegments";
import {
  DEFAULT_KARAOKE_OPTIONS,
  KaraokeOptions,
  layOutVoices,
  LyricSegment,
  LyricsLine,
  LyricsScreen,
  parseLyrics,
  VoiceTrackRender,
} from "./timing";
import { DEFAULT_VOICE_ID, parseAnnotatedLyrics } from "./voices";

const options: KaraokeOptions = {
  ...DEFAULT_KARAOKE_OPTIONS,
  addTitleScreen: false,
  countInMode: "none",
  instrumentalThreshold: 0,
  addStaggeredLines: false,
};

/**
 * Get every voice's untimed segments for `text`.
 */
function untimed(text: string): Record<string, TimedSegment[]> {
  const { voices, lyricTextByVoice } = parseAnnotatedLyrics(text);
  return Object.fromEntries(
    voices.map((voice) => [voice, parseLyrics(lyricTextByVoice[voice], true).map(fromLyric)]),
  );
}

function starts(segments: TimedSegment[]): (number | undefined)[] {
  return segments.map(({ start }) => start);
}

describe("documentLines", () => {
  it("counts the lines that hold lyrics, and skips blank lines and spacers", () => {
    const text = "Mi/la_dor\nsen_ta\n\n/\nvo_ri";
    expect(documentLines(text)).toEqual([
      { from: 0, voices: [DEFAULT_VOICE_ID], indexByVoice: { [DEFAULT_VOICE_ID]: 0 } },
      { from: 10, voices: [DEFAULT_VOICE_ID], indexByVoice: { [DEFAULT_VOICE_ID]: 1 } },
      { from: 18, voices: [DEFAULT_VOICE_ID], indexByVoice: { [DEFAULT_VOICE_ID]: 2 } },
    ]);
  });

  it("numbers the lines of each voice that a tag names", () => {
    const text = "[Ana]lo_ma\n[Ben]ti_ra\nsu_ve\n[Ana+Ben]pe_la";
    expect(documentLines(text).map(({ voices, indexByVoice }) => [voices, indexByVoice])).toEqual([
      [["Ana"], { Ana: 0 }],
      [["Ben"], { Ben: 0 }],
      [["Ben"], { Ben: 1 }],
      [["Ana", "Ben"], { Ana: 1, Ben: 2 }],
    ]);
  });
});

describe("lineAt", () => {
  const lines = documentLines("\nlo_ma\n\nti_ra");

  it("finds the line the offset is on", () => {
    expect(lineAt(lines, 10)?.from).toBe(8);
  });

  it("takes the line above a blank line, or the first line above every line", () => {
    expect(lineAt(lines, 7)?.from).toBe(1);
    expect(lineAt(lines, 0)?.from).toBe(1);
  });

  it("finds nothing without lyrics", () => {
    expect(lineAt([], 0)).toBeNull();
  });

  it("takes the line below a spacer at the top of a page, or between two lines of a page", () => {
    const text = "lo\n\n/\n/\nti\n/\nra";
    const spacers = documentLines(text);
    expect(lineAt(spacers, text.lastIndexOf("/"))).toBe(spacers[2]);
    expect(lineAt(spacers, text.indexOf("/"))).toBe(spacers[1]);
  });

  it("takes the line above a spacer at the bottom of a page", () => {
    const text = "lo\n/\n\nti";
    const spacers = documentLines(text);
    expect(lineAt(spacers, text.indexOf("/"))).toBe(spacers[0]);
  });

  it("takes the line below a tag on a line of its own", () => {
    const text = "[a]lo\n\n[b]\nti";
    const tagged = documentLines(text);
    expect(lineAt(tagged, text.indexOf("[b]"))).toBe(tagged[1]);
  });

  it("takes the line below a tag line above a blank line, and the line above a spacer before the tag line", () => {
    const text = "[a]lo\n/\n[b]\n\nti";
    const tagged = documentLines(text);
    expect(lineAt(tagged, text.indexOf("[b]"))).toBe(tagged[1]);
    expect(lineAt(tagged, text.indexOf("\n\n") + 1)).toBe(tagged[1]);
    expect(lineAt(tagged, text.indexOf("/"))).toBe(tagged[0]);
  });
});

describe("lineHeads", () => {
  it("finds the first segment of each line", () => {
    const segments = parseLyrics("a_b\nc\n\nd/e_f", true).map(fromLyric);
    expect(lineHeads(segments)).toEqual([0, 2, 3]);
  });
});

describe("withStandInTimings", () => {
  it("times untimed lyrics in the order of the text, with a pause after each line and a longer pause after each page", () => {
    const text = "lo_ma\nti\n\nsu";
    const { segmentsByVoice, standInsEnd } = withStandInTimings(untimed(text), documentLines(text));
    const segments = segmentsByVoice[DEFAULT_VOICE_ID];
    const [lo, ma, ti, su] = segments;

    expect(lo.start).toBe(1);
    expect(ma.start).toBeCloseTo(lo.end!);
    expect(ti.start).toBeGreaterThan(ma.end!);
    expect(ti.start! - ma.end!).toBeLessThan(su.start! - ti.end!);
    expect(standInsEnd).toBe(su.end);
  });

  it("keeps the timed segments, and times the untimed head before them and the tail after them", () => {
    const text = "lo_ma\nti_ra\nsu_ve";
    const segments: TimedSegment[] = [
      { text: "lo_" },
      { text: "ma\n" },
      { text: "ti_", start: 10, end: 10.5 },
      { text: "ra\n", start: 11, end: 12 },
      { text: "su_" },
      { text: "ve" },
    ];
    const { segmentsByVoice } = withStandInTimings(
      { [DEFAULT_VOICE_ID]: segments },
      documentLines(text),
    );
    const timed = segmentsByVoice[DEFAULT_VOICE_ID];

    expect(timed[2]).toEqual(segments[2]);
    expect(timed[3]).toEqual(segments[3]);
    expect(timed[1].end).toBeLessThan(10);
    expect(timed[4].start).toBeGreaterThan(12);
    expect(starts(segments)).toEqual([undefined, undefined, 10, 11, undefined, undefined]);
  });

  it("squeezes an untimed head that has no room before the first timing", () => {
    const text = "lo_ma_ti_ra\nsu";
    const segments: TimedSegment[] = [
      { text: "lo_" },
      { text: "ma_" },
      { text: "ti_" },
      { text: "ra\n" },
      { text: "su", start: 0.5 },
    ];
    const { segmentsByVoice } = withStandInTimings(
      { [DEFAULT_VOICE_ID]: segments },
      documentLines(text),
    );
    const timed = segmentsByVoice[DEFAULT_VOICE_ID];

    expect(timed[0].start).toBe(0);
    expect(timed[3].end).toBeLessThanOrEqual(0.5);
  });

  it("places an untimed voice's line between the timed lines of another voice around it", () => {
    const text = "[Ana]lo_ma\n[Ben]ti_ra\n[Ana]su_ve";
    const segmentsByVoice = untimed(text);
    segmentsByVoice.Ana = [
      { text: "lo_", start: 10 },
      { text: "ma\n", start: 11, end: 12 },
      { text: "su_", start: 20 },
      { text: "ve", start: 21, end: 22 },
    ];
    const { Ben } = withStandInTimings(segmentsByVoice, documentLines(text)).segmentsByVoice;

    expect(Ben[0].start).toBeGreaterThan(12);
    expect(Ben[1].end).toBeLessThan(20);
  });

  it("times a line two voices sing with the voice that timed it", () => {
    const text = "[Ana+Ben]lo_ma";
    const segmentsByVoice = untimed(text);
    segmentsByVoice.Ana = [
      { text: "lo_", start: 3 },
      { text: "ma", start: 4, end: 5 },
    ];
    const { Ben } = withStandInTimings(segmentsByVoice, documentLines(text)).segmentsByVoice;

    expect(Ben).toEqual([
      { text: "lo_", start: 3, end: undefined },
      { text: "ma", start: 4, end: 5 },
    ]);
  });

  it("never sends a voice back in time when another voice gives its untimed lines their places", () => {
    // Ben's timed line is sung after Ana's last line, though the text lists it first.
    const text = "[Ben]ti_ra\n[Ana]lo_ma\n[Ben]su_ve";
    const segmentsByVoice = untimed(text);
    segmentsByVoice.Ben = [
      { text: "ti_", start: 30 },
      { text: "ra\n", start: 31, end: 32 },
      { text: "su_" },
      { text: "ve" },
    ];
    segmentsByVoice.Ana = [
      { text: "lo_", start: 5 },
      { text: "ma", start: 6, end: 7 },
    ];
    const { Ben } = withStandInTimings(segmentsByVoice, documentLines(text)).segmentsByVoice;

    expect(Ben[2].start).toBeGreaterThanOrEqual(32);
    expect(Ben[3].start).toBeGreaterThanOrEqual(Ben[2].start!);
  });

  it("needs no stand-in for timed lyrics", () => {
    const text = "lo";
    const timings = withStandInTimings(
      { [DEFAULT_VOICE_ID]: [{ text: "lo", start: 1, end: 2 }] },
      documentLines(text),
    );
    expect(timings.standInsEnd).toBeNull();
    expect(previewDuration(timings, 60)).toBe(60);
  });
});

describe("previewDuration", () => {
  it("runs past the song's end when the stand-ins do", () => {
    const text = "lo";
    const timings = withStandInTimings(untimed(text), documentLines(text));
    expect(previewDuration(timings, 0)).toBeGreaterThan(timings.standInsEnd!);
  });
});

describe("previewTimes", () => {
  const segments: TimedSegment[] = [
    { text: "lo_", start: 10 },
    { text: "ma\n\n", start: 11, end: 13 },
    { text: "ti\n", start: 20, end: 21 },
    { text: "ra\n\n", start: 22, end: 23 },
    { text: "su", start: 30, end: 31 },
  ];
  const [render] = layOutVoices([{ voice: "", segments, options }], 40, "", "");

  /**
   * Get the preview times of a song with `track` as its only voice.
   */
  function singleVoiceTimes(track: VoiceTrackRender, headIndex: number): PreviewTimes | null {
    return previewTimes([track], track, headIndex);
  }

  it("shows the line's page when the line appears, and the pages around it whole", () => {
    const [, second, third] = render.screens;
    const times = singleVoiceTimes(render, 3)!;

    expect(times.current).toBeGreaterThan(second.startTimestamp!);
    expect(times.current).toBeLessThan(second.startTimestamp! + 1);
    expect(times.previous).toBeLessThan(second.startTimestamp!);
    expect(times.next).toBeGreaterThanOrEqual(third.startTimestamp!);
  });

  it("has no previous page on the first page, and no next page on the last", () => {
    expect(singleVoiceTimes(render, 0)?.previous).toBeNull();
    expect(singleVoiceTimes(render, 4)?.next).toBeNull();
  });

  it("finds nothing for a segment that starts no line", () => {
    expect(singleVoiceTimes(render, 1)).toBeNull();
  });

  /**
   * Get a render of pages of lines, each line shown over the period given.
   */
  function renderOf(...pages: [number, number][][]): VoiceTrackRender {
    let headIndex = 0;
    const screens = pages.map((periods) => {
      const page = new LyricsScreen(
        periods.map(([from, until]) => {
          const line = new LyricsLine([new LyricSegment("lo", from, until)]);
          line.headIndex = headIndex++;
          line.customDisplayStartTime = from;
          line.customDisplayEndTime = until;
          return line;
        }),
      );
      page.startTimestamp = periods[0][0];
      return page;
    });
    return { voice: "", styleName: "V0", displayParams: {}, screens, options };
  }

  it("shows the next page once its lines are all shown", () => {
    const pages = renderOf(
      [[0, 5]],
      [
        [10, 20],
        [12, 20],
        [11, 20],
      ],
    );
    expect(singleVoiceTimes(pages, 0)?.next).toBeCloseTo(12.02);
  });

  it("shows the next page when the largest number of its lines are shown", () => {
    const pages = renderOf(
      [[0, 5]],
      [
        [10, 14],
        [14, 20],
        [15, 20],
      ],
    );
    expect(singleVoiceTimes(pages, 0)?.next).toBeCloseTo(15.02);
  });

  it("shows the next page's first line when no two of its lines are shown together", () => {
    const pages = renderOf(
      [[0, 5]],
      [
        [10, 14],
        [14, 20],
      ],
    );
    expect(singleVoiceTimes(pages, 0)?.next).toBeCloseTo(10.02);
  });

  it("never takes the line's own page as the next page", () => {
    const pages = renderOf(
      [[0, 5]],
      [
        [10, 20],
        [12, 20],
      ],
    );
    expect(singleVoiceTimes(pages, 1)?.next).toBeNull();
  });

  it("shows the page changes of every voice around the line", () => {
    const ana = renderOf([[0, 9]], [[10, 20]]);
    const ben = renderOf([[4, 11]], [[14, 20]]);
    const times = previewTimes([ana, ben], ana, 1)!;

    expect(times.previous).toBeCloseTo(4.02);
    expect(times.next).toBeCloseTo(14.02);
  });
});
