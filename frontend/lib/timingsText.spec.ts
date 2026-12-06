import { describe, expect, test } from "vitest";
import {
  BRACKETS_REMOVED,
  DISPLAY_PERIOD_WIDENED,
  MARKUP_REMOVED,
  MUTE_PERIOD_WIDENED,
  SPACER_BOUNDS_DROPPED,
  SPACER_MUTE_DROPPED,
  SPACER_PAGE_DROPPED,
  TIMES_WENT_BACKWARDS,
  VOICE_LEFT_OUT,
} from "./importWarnings";
import { parseLyrics } from "./timing";
import { TimedSegment, fromLyric } from "./timedSegments";
import { parseAnnotatedLyrics } from "./voices";
import {
  TimingsTextError,
  formatTimecode,
  isTimingsText,
  parseTimingsDraft,
  parseTimingsText,
  writeTimingsDraft,
  writeTimingsText,
  writeVoiceTimingsText,
} from "./timingsText";

const file = (...rows: string[]) => rows.join("\n") + "\n";
const signed = (...rows: string[]) => file("Toul timings 3", ...rows);
const voice = (text: string, name = "Voice 1") => parseTimingsText(text).voices[name];
const texts = (segments: TimedSegment[]) => segments.map(({ text }) => text);

describe("isTimingsText", () => {
  test("recognises the signature, whatever its version", () => {
    expect(isTimingsText(file("Toul timings 1"))).toBe(true);
    expect(isTimingsText("\uFEFF\r\n# exported\r\n  Toul timings 7  \r\n")).toBe(true);
  });

  test("doesn't take lyrics or JSON for timings", () => {
    expect(isTimingsText("[Anna] Toul timings 1")).toBe(false);
    expect(isTimingsText("Hel/lo_world\nToul timings 1")).toBe(false);
    expect(isTimingsText('{"version": 2, "voices": {}}')).toBe(false);
    expect(isTimingsText("")).toBe(false);
  });
});

describe("parseTimingsText", () => {
  test("reads the example of the format", () => {
    const { voices, warnings } = parseTimingsText(
      file(
        "Toul timings 1",
        "",
        'voice "Voice 1"',
        "",
        "page",
        "",
        "00:25.33",
        '"▅▅▅▅▅▅▅▅▅▅▅"  00:25.87',
        "00:28.09",
        "",
        "00:25.33",
        '"Been "  00:27.99',
        '"a "     00:28.37',
        '"fol"    00:30.52',
        '"low"    00:31.01  00:31.77',
        "00:35.71",
        "",
        "page",
        "",
        "-",
        "-",
        "",
        "00:40.15",
        '"▅▅▅▅▅▅▅▅▅▅▅"  00:40.57',
        "00:42.29",
      ),
    );
    expect(voices["Voice 1"]).toEqual([
      { text: "▅▅▅▅▅▅▅▅▅▅▅\n", start: 25.87, displayStart: 25.33, displayEnd: 28.09 },
      { text: "Been_", start: 27.99, displayStart: 25.33, displayEnd: 35.71 },
      { text: "a_", start: 28.37 },
      { text: "fol/", start: 30.52 },
      { text: "low\n\n", start: 31.01, end: 31.77 },
      {
        text: "▅▅▅▅▅▅▅▅▅▅▅",
        start: 40.57,
        displayStart: 40.15,
        displayEnd: 42.29,
        spacersBefore: 1,
      },
    ]);
    expect(warnings).toEqual([]);
  });

  test("puts rows before any voice row in the default voice", () => {
    expect(texts(voice(signed("-", '"hi"', "-")))).toEqual(["hi"]);
  });

  test("reads several voices, with escaped quotes in their names", () => {
    const { voices } = parseTimingsText(
      signed('voice "Anna"', "-", '"one"  00:01.00', "-", 'voice "Ben \\"B\\""', "-", '"two"', "-"),
    );
    expect(voices).toEqual({
      Anna: [{ text: "one", start: 1 }],
      'Ben "B"': [{ text: "two" }],
    });
  });

  describe("interleaved voices", () => {
    const v4 = (...rows: string[]) => file("Toul timings 4", ...rows);

    test("give the lines below a voice row to that voice, even when the voice is named again", () => {
      const { voices, lyricText } = parseTimingsText(
        v4(
          'voice "Anna"',
          "-",
          '"one"  00:01.00',
          "-",
          'voice "Ben"',
          "-",
          '"two"  00:02.00',
          "-",
          'voice "Anna"',
          "-",
          '"three"  00:03.00',
          "-",
        ),
      );
      expect(voices).toEqual({
        Anna: [
          { text: "one\n", start: 1 },
          { text: "three", start: 3 },
        ],
        Ben: [{ text: "two", start: 2 }],
      });
      expect(lyricText).toBe("[Anna]\none\n[Ben]\ntwo\n[Anna]\nthree");
    });

    test("break the page of every voice with a line above the page row, and of no other voice", () => {
      const { voices, lyricText } = parseTimingsText(
        v4(
          'voice "Anna"',
          "-",
          '"one"',
          "-",
          "page",
          'voice "Ben"',
          "-",
          '"two"',
          "-",
          'voice "Anna"',
          "-",
          '"three"',
          "-",
          'voice "Ben"',
          "-",
          '"four"',
          "-",
        ),
      );
      expect(texts(voices.Anna)).toEqual(["one\n\n", "three"]);
      expect(texts(voices.Ben)).toEqual(["two\n", "four"]);
      expect(lyricText).toBe("[Anna]\none\n\n[Ben]\ntwo\n[Anna]\nthree\n[Ben]\nfour");
    });

    test("count a spacer for its own voice, whatever lines come between", () => {
      const { voices } = parseTimingsText(
        v4(
          'voice "Anna"',
          "-",
          '"one"',
          "-",
          'voice "Ben"',
          "-",
          "-",
          'voice "Anna"',
          "-",
          '"two"',
          "-",
          'voice "Ben"',
          "-",
          '"three"',
          "-",
        ),
      );
      expect(voices.Anna).toEqual([{ text: "one\n" }, { text: "two" }]);
      expect(voices.Ben).toEqual([{ text: "three", spacersBefore: 1 }]);
    });

    test("keep the textless syllables of a voice that ends before another voice's line", () => {
      const { voices, lyricText } = parseTimingsText(
        v4(
          'voice "Anna"',
          "-",
          '"one"  00:01.00',
          "-",
          "-",
          '""  00:02.00',
          "-",
          'voice "Ben"',
          "-",
          '"two"  00:03.00',
          "-",
        ),
      );
      expect(voices.Anna).toEqual([
        { text: "one", start: 1 },
        { text: "", start: 2 },
      ]);
      expect(lyricText).toBe("[Anna]\none\n[Ben]\ntwo");
    });
  });

  test("reads every form of a syllable row", () => {
    const segments = voice(
      signed(
        "-",
        '"a "  00:01.00  00:01.50',
        '"b "  00:02.00',
        '"c "  -  00:03.50',
        '"d "',
        '"e "  -  -',
        '"f"  00:04.00  -',
        "-",
      ),
    );
    expect(segments).toEqual([
      { text: "a_", start: 1, end: 1.5 },
      { text: "b_", start: 2 },
      { text: "c_", end: 3.5 },
      { text: "d_" },
      { text: "e_" },
      { text: "f", start: 4 },
    ]);
  });

  test("reads escapes, and keeps a backslash before anything else", () => {
    expect(texts(voice(signed("-", '"say \\"hi\\" \\\\ \\n"', "-")))).toEqual(['say "hi" \\ \\n']);
  });

  test("ignores comments outside quotes only", () => {
    const segments = voice(
      signed("# a comment", "-  # automatic", '"a # b"  00:01.00  # the first', "-"),
    );
    expect(segments).toEqual([{ text: "a # b", start: 1 }]);
  });

  test("reads one to three digit minutes", () => {
    const segments = voice(signed("-", '"a "  1:02.03', '"b "  12:00.00', '"c"  123:00.00', "-"));
    expect(segments.map(({ start }) => start)).toEqual([62.03, 720, 7380]);
  });

  test("reads CRLF rows, a BOM, and indented rows", () => {
    const text = '﻿Toul timings 1\r\n\r\n  -\r\n  "a"  00:01.00  \r\n-\r\n';
    expect(voice(text)).toEqual([{ text: "a", start: 1 }]);
  });

  test("ignores a page with no lines", () => {
    expect(
      texts(voice(signed("page", "page", "-", '"a"', "-", "page", "page", "-", '"b"', "-"))),
    ).toEqual(["a\n\n", "b"]);
  });

  test("reads an empty voice", () => {
    expect(parseTimingsText(signed('voice "Anna"')).voices).toEqual({ Anna: [] });
    expect(parseTimingsText(file("Toul timings 1")).voices).toEqual({});
  });

  describe("errors", () => {
    const rowOf = (text: string) => {
      try {
        parseTimingsText(text);
      } catch (e) {
        expect(e).toBeInstanceOf(TimingsTextError);
        return (e as TimingsTextError).row;
      }
      throw new Error("No error was thrown");
    };

    test("requires the signature", () => {
      expect(() => parseTimingsText(file("", "-", '"a"', "-"))).toThrow(
        'Row 2: A timings file starts with "Toul timings 4".',
      );
      expect(() => parseTimingsText("")).toThrow("Row 1:");
    });

    test("refuses an unknown version", () => {
      expect(() => parseTimingsText(file("Toul timings 5"))).toThrow(
        "Row 1: Version 5 of the timings format isn't supported.",
      );
    });

    test("refuses a row it doesn't know", () => {
      expect(() => parseTimingsText(signed("-", "a", "-"))).toThrow(
        "Row 3: This row isn't a voice, a page, a time, a syllable or a break.",
      );
      expect(rowOf(signed("-", '"a" 1.00', "-"))).toBe(3);
      expect(rowOf(signed("-", '"a" 00:60.00', "-"))).toBe(3);
      expect(rowOf(signed("-", '"a" 00:01.00 00:02.00 00:03.00', "-"))).toBe(3);
      expect(rowOf(signed("-", '"a', "-"))).toBe(3);
    });

    test("refuses a voice with no name", () => {
      expect(() => parseTimingsText(signed('voice ""'))).toThrow("Row 2: A voice needs a name.");
    });

    test("refuses a syllable outside a line", () => {
      expect(() => parseTimingsText(signed("page", '"a"'))).toThrow(
        "Row 3: A syllable has to be inside a line, between a header and a footer.",
      );
      expect(() => parseTimingsText(signed("page", '"a"'))).not.toThrow("missing its footer");
    });

    test("points at the line before when a footer seems missing", () => {
      expect(() => parseTimingsText(signed("-", '"a"', "-", '"b"', "-"))).toThrow(
        "Row 5: A syllable has to be inside a line, between a header and a footer. The line before may be missing its footer.",
      );
    });

    test("names the header of a line left open", () => {
      expect(rowOf(signed("page", "00:01.00", '"a"', "page"))).toBe(3);
      expect(rowOf(signed("-", '"a"', 'voice "Anna"'))).toBe(2);
      expect(() => parseTimingsText(signed("", "-", '"a"'))).toThrow(
        "Row 3: This line has no footer.",
      );
    });

    test("flags a line whose times go backwards in a file, and warns", () => {
      const { voices, warnings } = parseTimingsText(
        signed("-", '"a"  00:05.00', "-", "-", '"b "  00:01.00', '"c"  00:02.00', "-"),
      );

      expect(voices["Voice 1"]).toEqual([
        { text: "a\n", start: 5 },
        { text: "b_", start: 1, review: "moved" },
        { text: "c", start: 2, review: "moved" },
      ]);
      expect(warnings).toEqual([TIMES_WENT_BACKWARDS]);
    });

    test("reads only the voices asked for, and warns about the others", () => {
      const text = signed(
        'voice "Anna"',
        "-",
        '"a"  00:01.00',
        "-",
        'voice "Gone"',
        "-",
        '"b"  00:05.00',
        '"c"  00:02.00',
        "-",
        'voice "Old"',
        "-",
        '"d"  00:03.00',
        "-",
      );

      const { voices, warnings } = parseTimingsText(text, ["Anna"]);

      expect(Object.keys(voices)).toEqual(["Anna"]);
      expect(warnings).toEqual([`${VOICE_LEFT_OUT} (×2)`]);
    });

    test("leaves an end with no start out of the check", () => {
      expect(
        voice(signed("-", '"a "  00:02.00', '"b "  -  00:01.00', '"c"  00:03.00', "-")),
      ).toEqual([
        { text: "a_", start: 2 },
        { text: "b_", end: 1 },
        { text: "c", start: 3 },
      ]);
    });

    test("refuses an empty syllable before the last one with text", () => {
      expect(() => parseTimingsText(signed("-", '"a "', '""', '"b"', "-"))).toThrow(
        "Row 4: A syllable needs text, unless it comes after the voice's last syllable with text.",
      );
      expect(rowOf(signed("-", '" "', "-", "-", '"b"', "-"))).toBe(3);
    });
  });

  test("keeps empty syllables after the last one with text", () => {
    const segments = voice(
      signed("-", '"a"  00:01.00', '""  00:02.00', "-", "-", '""  00:03.00', "-"),
    );
    expect(segments).toEqual([
      { text: "a", start: 1 },
      { text: "", start: 2 },
      { text: "", start: 3 },
    ]);
  });

  describe("separators", () => {
    test("come from the structure and the trailing spaces", () => {
      const segments = voice(
        signed(
          "page",
          "-",
          '"to"',
          '"mor"',
          '"row "',
          '"night "',
          "-",
          "-",
          '"again"',
          "-",
          "page",
          "-",
          '"end"',
          "-",
        ),
      );
      expect(texts(segments)).toEqual(["to/", "mor/", "row_", "night\n", "again\n\n", "end"]);
    });

    test("move a leading space to the previous syllable", () => {
      expect(texts(voice(signed("-", '"to"', '" mor"', '"row"', "-")))).toEqual([
        "to_",
        "mor/",
        "row",
      ]);
    });

    test("ignore spaces around a line", () => {
      expect(texts(voice(signed("-", '"a "', "-", "-", '" b "', "-")))).toEqual(["a\n", "b"]);
    });
  });

  describe("spacers", () => {
    test("are counted on the line below them", () => {
      const segments = voice(
        signed("-", "-", "-", '"a"', "-", "-", "-", "-", "-", "-", '"b"', "-"),
      );
      expect(segments).toEqual([
        { text: "a\n", spacersBefore: 1 },
        { text: "b", spacersBefore: 2 },
      ]);
    });

    test("at the bottom of a page are counted on its last line", () => {
      const segments = voice(
        signed("-", '"a "', '"b"', "-", "-", "-", "page", "-", "-", "-", '"c"', "-", "-", "-"),
      );
      expect(segments).toEqual([
        { text: "a_", spacersAfter: 1 },
        { text: "b\n\n" },
        { text: "c", spacersBefore: 1, spacersAfter: 1 },
      ]);
    });
  });

  describe("removes what the lyrics can't hold", () => {
    test("a / or _ in the text", () => {
      const { voices, warnings } = parseTimingsText(signed("-", '"a/b "', '"c_d"', "-"));
      expect(texts(voices["Voice 1"])).toEqual(["ab_", "cd"]);
      expect(warnings).toEqual([`${MARKUP_REMOVED} (×2)`]);
    });

    test("brackets starting a line", () => {
      const { voices, warnings } = parseTimingsText(
        signed("-", '"[Anna] "', '"sings"', "-", "-", '"a [b]"', "-"),
      );
      expect(texts(voices["Voice 1"])).toEqual(["Anna_", "sings\n", "a [b]"]);
      expect(warnings).toEqual([BRACKETS_REMOVED]);
    });

    test("the display period of a spacer", () => {
      const { voices, warnings } = parseTimingsText(
        signed("00:01.00", "00:02.00", "-", '"a"  00:03.00', "-"),
      );
      expect(voices["Voice 1"]).toEqual([{ text: "a", start: 3, spacersBefore: 1 }]);
      expect(warnings).toEqual([SPACER_BOUNDS_DROPPED]);
    });

    test("a page holding only spacers", () => {
      const { voices, warnings } = parseTimingsText(
        signed("-", '"a"', "-", "page", "-", "-", "-", "-", "page", "-", '"b"', "-"),
      );
      expect(voices["Voice 1"]).toEqual([{ text: "a\n\n" }, { text: "b" }]);
      expect(warnings).toEqual([SPACER_PAGE_DROPPED]);
    });
  });

  describe("row breaks", () => {
    test("follow the syllable before them, at a word break or within a word", () => {
      expect(
        texts(voice(signed("-", '"home "  00:01.00', "|", '"o"  00:02.00', "|", '"ver"', "-"))),
      ).toEqual(["home|", "o/|", "ver"]);
    });

    test("count once when repeated", () => {
      expect(texts(voice(signed("-", '"a "', "|", "|", '"b"', "-")))).toEqual(["a|", "b"]);
    });

    test("are refused before a line's first syllable or after its last, naming the row", () => {
      expect(() => parseTimingsText(signed("-", "|", '"a"', "-"))).toThrow(
        "Row 3: A break has to come after a syllable of its line.",
      );
      expect(() => parseTimingsText(signed("-", '"a"', "|", "-"))).toThrow(
        "Row 4: A break has to come before a syllable of its line.",
      );
      expect(() => parseTimingsText(signed("|"))).toThrow(
        "Row 2: A break has to come after a syllable of its line.",
      );
    });

    test("are removed from a syllable's text", () => {
      const { voices, warnings } = parseTimingsText(signed("-", '"a|b"', "-"));
      expect(texts(voices["Voice 1"])).toEqual(["ab"]);
      expect(warnings).toEqual([MARKUP_REMOVED]);
    });
  });

  describe("display periods", () => {
    test("are widened to contain the line's timings, with one warning", () => {
      const { voices, warnings } = parseTimingsText(
        signed(
          "00:02.00",
          '"a "  00:01.00',
          '"b"   00:01.50',
          "00:01.20",
          "00:02.50",
          '"c"  00:03.00  00:03.50',
          "00:03.20",
        ),
      );
      // The open end of "b" runs to the start of "c".
      expect(voices["Voice 1"]).toEqual([
        { text: "a_", start: 1, displayStart: 1, displayEnd: 3 },
        { text: "b\n", start: 1.5 },
        { text: "c", start: 3, end: 3.5, displayStart: 2.5, displayEnd: 3.5 },
      ]);
      expect(warnings).toEqual([`${DISPLAY_PERIOD_WIDENED} (×2)`]);
    });

    test("leave the last line's open end alone", () => {
      const { voices, warnings } = parseTimingsText(signed("-", '"a"  00:01.00', "00:01.00", ""));
      expect(voices["Voice 1"][0].displayEnd).toBe(1);
      expect(warnings).toEqual([]);
    });

    test("are dropped on a line that draws nothing", () => {
      const [segment] = voice(signed("00:01.00", '"a"', "00:02.00"));
      expect(segment).not.toHaveProperty("displayStart");
      expect(segment).not.toHaveProperty("displayEnd");
    });

    test("count an interpolated hole as drawn", () => {
      const { voices } = parseTimingsText(
        signed("-", '"a"  00:01.00', "-", "00:01.50", '"b"', "00:01.60", "-", '"c"  00:03.00', "-"),
      );
      expect(voices["Voice 1"][1].displayStart).toBe(1.5);
      expect(voices["Voice 1"][1].displayEnd).toBe(3);
    });
  });

  describe("muted periods", () => {
    test("follow the display bounds in the header and footer", () => {
      const { voices, warnings } = parseTimingsText(
        signed(
          "00:25.33  00:25.10",
          '"Been "  00:27.99',
          '"a "     00:28.37',
          '"long "  00:28.74  00:29.50',
          "-  00:31.20",
        ),
      );
      expect(voices["Voice 1"][0]).toEqual({
        text: "Been_",
        start: 27.99,
        displayStart: 25.33,
        muteStart: 25.1,
        muteEnd: 31.2,
      });
      expect(warnings).toEqual([]);
    });

    test("are automatic in a version 1 file", () => {
      const [segment] = voice(file("Toul timings 1", "00:00.50", '"a"  00:01.00', "-"));
      expect(segment).toEqual({ text: "a", start: 1, displayStart: 0.5 });
    });

    test("are clamped to the line's timings, with one warning", () => {
      const { voices, warnings } = parseTimingsText(
        signed(
          "-  00:01.50",
          '"a "  00:01.00  00:01.10',
          '"b"   00:01.20  00:02.00',
          "-  00:01.80",
          "-  00:03.50",
          '"c"  00:03.00  00:04.00',
          "-",
        ),
      );
      expect(voices["Voice 1"][0]).toMatchObject({ muteStart: 1.1, muteEnd: 2 });
      expect(voices["Voice 1"][2]).toMatchObject({ muteStart: 3.2 });
      expect(warnings).toEqual([`${MUTE_PERIOD_WIDENED} (×2)`]);
    });

    test("are dropped on a spacer", () => {
      const { voices, warnings } = parseTimingsText(
        signed("-  00:01.00", "-", "-", '"a"  00:03.00', "-"),
      );
      expect(voices["Voice 1"]).toEqual([{ text: "a", start: 3, spacersBefore: 1 }]);
      expect(warnings).toEqual([SPACER_MUTE_DROPPED]);
    });
  });
});

describe("writeTimingsText", () => {
  test("writes a stored mute bound after the display bound, and leaves out an automatic one", () => {
    const segments: TimedSegment[] = [
      { text: "Been_", start: 27.99, displayStart: 25.33, muteStart: 25.1, muteEnd: 31.2 },
      { text: "long", start: 28.74, end: 29.5 },
    ];
    expect(writeVoiceTimingsText(segments)).toBe(
      file(
        "page",
        "",
        "00:25.33  00:25.10",
        '"Been "  00:27.99',
        '"long"   00:28.74  00:29.50',
        "-  00:31.20",
      ),
    );
  });

  test("lays out pages and lines, aligning the times per line", () => {
    const segments: TimedSegment[] = [
      { text: "Been_", start: 27.99, displayStart: 25.33, displayEnd: 35.71 },
      { text: "a_", start: 28.37 },
      { text: "fol/", start: 30.52 },
      { text: "low\n\n", start: 31.01, end: 31.77 },
      { text: "Some/", start: 70.15 },
      { text: "thing_" },
      { text: "some/", start: 70.87 },
      { text: "where", start: 71.9, end: 72.39 },
    ];
    expect(
      writeTimingsText({ "Voice 1": segments }, "Been a fol/low\n\nSome/thing some/where"),
    ).toBe(
      file(
        "Toul timings 4",
        "",
        'voice "Voice 1"',
        "",
        "page",
        "",
        "00:25.33",
        '"Been "  00:27.99',
        '"a "     00:28.37',
        '"fol"    00:30.52',
        '"low"    00:31.01  00:31.77',
        "00:35.71",
        "",
        "page",
        "",
        "-",
        '"Some"    01:10.15',
        '"thing "',
        '"some"    01:10.87',
        '"where"   01:11.90  01:12.39',
        "-",
      ),
    );
  });

  test("writes an end with no start, and escapes quotes and backslashes", () => {
    const text = writeTimingsText({ 'A "b"': [{ text: 'x"\\', end: 1 }] }, '[A "b"] x"\\');
    expect(text).toBe(
      file(
        "Toul timings 4",
        "",
        'voice "A \\"b\\""',
        "",
        "page",
        "",
        "-",
        '"x\\"\\\\"  -  00:01.00',
        "-",
      ),
    );
  });

  const voiceRows = (text: string) => text.split("\n").filter((row) => row.startsWith("voice"));

  test("writes the lyrics' voices, untimed when a voice has no segments, and no other voices", () => {
    const text = writeTimingsText(
      {
        Old: [{ text: "a", start: 1 }],
        Anna: [{ text: "b" }],
        Gone: [{ text: "c" }],
        Ben: [{ text: "d", start: 2 }],
      },
      "[Ben] d\n[Anna] b\n[Cleo] e",
    );
    expect(voiceRows(text)).toEqual(['voice "Ben"', 'voice "Anna"', 'voice "Cleo"']);
    expect(text).toContain(file('voice "Cleo"', "", "-", '"e"', "-"));
  });

  test("writes every timed voice when there are no lyrics", () => {
    const text = writeTimingsText(
      { "Voice 1": [{ text: "", start: 1 }], Untimed: [{ text: "a" }] },
      "",
    );
    expect(voiceRows(text)).toEqual(['voice "Voice 1"']);
  });

  test("writes the lines of every voice in the order of the lyrics", () => {
    const lyrics = "[Anna]\nWhere did\n[Ben]\nDown by\n[Anna+Ben]\nOh\n\n[Anna]\nWait";
    const text = writeTimingsText(
      {
        Anna: [
          { text: "Where_", start: 12.1 },
          { text: "did\n", start: 12.4, end: 13 },
          { text: "Oh\n\n", start: 16.5, end: 17.8 },
          { text: "Wait", start: 19 },
        ],
        Ben: [
          { text: "Down_", start: 14.5 },
          { text: "by\n", start: 14.8 },
          { text: "Oh", start: 16.55, end: 17.85 },
        ],
      },
      lyrics,
    );
    expect(text).toBe(
      file(
        "Toul timings 4",
        "",
        'voice "Anna"',
        "",
        "page",
        "",
        "-",
        '"Where "  00:12.10',
        '"did"     00:12.40  00:13.00',
        "-",
        "",
        'voice "Ben"',
        "",
        "-",
        '"Down "  00:14.50',
        '"by"     00:14.80',
        "-",
        "",
        'voice "Anna"',
        "",
        "-",
        '"Oh"  00:16.50  00:17.80',
        "-",
        "",
        'voice "Ben"',
        "",
        "-",
        '"Oh"  00:16.55  00:17.85',
        "-",
        "",
        'voice "Anna"',
        "",
        "page",
        "",
        "-",
        '"Wait"  00:19.00',
        "-",
      ),
    );
  });

  test("writes a line sung by several voices once per voice, in the order of the voices' first appearance", () => {
    const text = writeTimingsText(
      { Anna: [{ text: "ka\n" }, { text: "lo" }], Ben: [{ text: "lo" }] },
      "[Anna] ka\n[Ben+Anna] lo",
    );
    expect(voiceRows(text)).toEqual(['voice "Anna"', 'voice "Ben"']);
  });

  test("writes a voice out of step with the lyrics on its own, after the other voices", () => {
    const text = writeTimingsText(
      {
        Anna: [{ text: "ka\n" }, { text: "lo" }],
        Ben: [{ text: "su\n" }, { text: "extra" }],
      },
      "[Ben] su\n[Anna] ka\nlo",
    );
    expect(voiceRows(text)).toEqual(['voice "Anna"', 'voice "Ben"']);
    expect(parseTimingsText(text).voices.Ben).toEqual([{ text: "su\n" }, { text: "extra" }]);
  });

  test("writes spacers as a header followed directly by its footer", () => {
    expect(
      writeVoiceTimingsText([
        { text: "a\n", start: 1, spacersBefore: 1 },
        { text: "b", start: 2, spacersBefore: 1, spacersAfter: 2 },
      ]),
    ).toBe(
      file(
        "page",
        "",
        "-",
        "-",
        "",
        "-",
        '"a"  00:01.00',
        "-",
        "",
        "-",
        "-",
        "",
        "-",
        '"b"  00:02.00',
        "-",
        "",
        "-",
        "-",
        "",
        "-",
        "-",
      ),
    );
  });

  test("puts empty syllables on the line of the last one with text", () => {
    const text = writeTimingsText(
      {
        "Voice 1": [
          { text: "a", start: 1 },
          { text: "", start: 2 },
        ],
      },
      "a",
    );
    expect(text).toContain(file("-", '"a"  00:01.00', '""   00:02.00', "-"));
  });

  test("writes segments stored before parseLyrics collapsed separators as what they draw", () => {
    const legacy: TimedSegment[] = [
      { text: "foo_\n", start: 1 },
      { text: "_", start: 1.5 },
      { text: "bar\n\n\n", start: 2 },
      { text: "", start: 2.5 },
      { text: "baz \n", start: 3 },
      { text: "al/", start: 3.5 },
      { text: "so /", start: 3.7 },
      { text: "qux\n", start: 4 },
    ];
    const { voices } = parseTimingsText(
      writeTimingsText({ "Voice 1": legacy }, "foo\nbar\n\nbaz\nal/so qux"),
    );
    expect(voices["Voice 1"]).toEqual([
      { text: "foo\n", start: 1 },
      { text: "bar\n\n", start: 2 },
      { text: "baz\n", start: 3 },
      { text: "al/", start: 3.5 },
      { text: "so_", start: 3.7 },
      { text: "qux", start: 4 },
    ]);
  });
});

describe("round trip", () => {
  const lyricSegments = (lyrics: string): TimedSegment[] =>
    parseLyrics(lyrics, true).map(fromLyric);

  test("keeps holes, open ends, ends with no start, textless timings, display and muted periods, and spacers", () => {
    const anna = lyricSegments("/\nHel/lo_world\n/\nsec/ond_line\n/\n\nnext_page\n/");
    Object.assign(anna[0], { start: 1, displayStart: 0.5, muteStart: 0.25, muteEnd: 2.5 });
    Object.assign(anna[1], { start: 1.25 });
    Object.assign(anna[2], { start: 1.5, end: 1.75 });
    Object.assign(anna[3], { end: 2.1, displayEnd: 4 });
    Object.assign(anna[4], { start: 2.5 });
    Object.assign(anna[5], { start: 3, end: 3.5 });
    Object.assign(anna[6], { start: 5, displayStart: 4.5, displayEnd: 6 });
    anna.push({ text: "", start: 7 }, { text: "" });
    const ben = lyricSegments("[not a tag]_just_words");
    ben[0].text = "not a tag_";
    ben[1].start = 1;
    const byVoice = { Anna: anna, Ben: ben };

    const { voices, warnings } = parseTimingsText(
      writeTimingsText(byVoice, "[Anna]\nHel/lo world\nsec/ond line\n\nnext page\n[Ben]\nwords"),
    );
    expect(voices).toEqual(byVoice);
    expect(warnings).toEqual([]);
  });

  test("keeps row breaks", () => {
    const lyrics = "Lan/terns_drift|home_o/|ver_the\nhill";
    const segments = lyricSegments(lyrics);
    segments.forEach((segment, i) => (segment.start = i));
    const written = writeTimingsText({ "Voice 1": segments }, lyrics);
    expect(written).toContain('"drift "  00:02.00\n|\n"home "');
    expect(parseTimingsText(written).voices["Voice 1"]).toEqual(segments);
  });

  test("rounds times to the centisecond", () => {
    const { voices } = parseTimingsText(
      writeTimingsText({ "Voice 1": [{ text: "a", start: 1.23456, end: 2.005 }] }, "a"),
    );
    expect(voices["Voice 1"]).toEqual([{ text: "a", start: 1.23, end: 2.01 }]);
  });

  test("gives back every voice's segments, and gives back lyrics already in the written layout unchanged", () => {
    const lyrics = [
      "[Anna]",
      "/",
      "Where_did",
      "[Ben]",
      "Down_by_the_ri/ver",
      "[Anna+Ben]",
      "Oh_oh",
      "/",
      "",
      "[Ben]",
      "Far|a/|way",
      "[Anna]",
      "Wait",
    ].join("\n");
    const { lyricTextByVoice } = parseAnnotatedLyrics(lyrics);
    const byVoice = Object.fromEntries(
      Object.entries(lyricTextByVoice).map(([voice, text]) => [voice, lyricSegments(text)]),
    );

    const { voices, lyricText } = parseTimingsText(writeTimingsText(byVoice, lyrics));
    expect(voices).toEqual(byVoice);
    expect(lyricText).toBe(lyrics);
  });
});

describe("the Edit tab's draft", () => {
  const segments: TimedSegment[] = [
    { text: "Been_", start: 27.99, displayStart: 25.33 },
    { text: "a\n\n", start: 28.37, end: 28.6 },
    { text: "road", start: 29.81 },
  ];
  const section = file(
    "page",
    "",
    "00:25.33",
    '"Been "  00:27.99',
    '"a"      00:28.37  00:28.60',
    "-",
    "",
    "page",
    "",
    "-",
    '"road"  00:29.81',
    "-",
  );

  test("has no signature, and no voice row when the default voice is the only voice", () => {
    expect(writeTimingsDraft({ "Voice 1": segments }, "Been a\n\nroad")).toBe(section);
    expect(writeVoiceTimingsText(segments)).toBe(section);
    expect(writeTimingsDraft({}, "")).toBe("");
  });

  test("names a voice of the lyrics even when the lyrics have no other voice", () => {
    expect(writeTimingsDraft({ Anna: segments }, "[Anna]\nBeen a\n\nroad")).toBe(
      'voice "Anna"\n\n' + section,
    );
  });

  test("reads back what it wrote", () => {
    expect(parseTimingsDraft(section)).toEqual({
      voices: { "Voice 1": segments },
      lyricText: "Been_a\n\nroad",
      warnings: [],
      voiceRows: { "Voice 1": 3 },
      backwardErrors: {},
    });
    expect(parseTimingsDraft("").voices).toEqual({});
  });

  test("spells out the lyrics the lyric parser reads", () => {
    const lyrics = "Be bop_a lu bop\n/\nShe's my ba/by\n\nAnd_here's_screen_two";
    const lyricSegments = parseLyrics(lyrics, true).map(fromLyric);
    const { voices } = parseTimingsDraft(writeTimingsDraft({ "Voice 1": lyricSegments }, lyrics));
    expect(voices["Voice 1"]).toEqual(lyricSegments);
  });

  test("rejects the signature, naming the signature's row", () => {
    expect(() => parseTimingsDraft(file("Toul timings 1", "-", '"a"', "-"))).toThrow(
      "Row 1: This is the first row of timings.txt, which the Edit tab leaves out.",
    );
    expect(() => parseTimingsDraft(file("-", "a", "-"))).toThrow(
      "Row 2: This row isn't a voice, a page, a time, a syllable or a break.",
    );
  });

  test("returns its warnings", () => {
    const { warnings } = parseTimingsDraft(file("00:05.00", '"a"  00:01.00', "-"));
    expect(warnings).toEqual([DISPLAY_PERIOD_WIDENED]);
  });

  test("writes several voices in the order of the lyrics, and returns the row naming each voice", () => {
    const byVoice: Record<string, TimedSegment[]> = {
      Anna: [
        { text: "zo\n", start: 1 },
        { text: "mi", start: 1.5, end: 2 },
      ],
      Ben: [{ text: "ka", start: 3 }],
    };
    const draft = file(
      'voice "Anna"',
      "",
      "page",
      "",
      "-",
      '"zo"  00:01.00',
      "-",
      "",
      'voice "Ben"',
      "",
      "-",
      '"ka"  00:03.00',
      "-",
      "",
      'voice "Anna"',
      "",
      "-",
      '"mi"  00:01.50  00:02.00',
      "-",
    );
    const lyrics = "[Anna]\nzo\n[Ben]\nka\n[Anna]\nmi";

    expect(writeTimingsDraft(byVoice, lyrics)).toBe(draft);
    expect(parseTimingsDraft(draft)).toEqual({
      voices: byVoice,
      lyricText: lyrics,
      warnings: [],
      voiceRows: { Anna: 1, Ben: 9 },
      backwardErrors: {},
    });
  });

  test("returns the error for the first time that goes backwards in each voice, rather than throwing the error", () => {
    const { backwardErrors } = parseTimingsDraft(
      file('voice "Anna"', "-", '"a "  00:02.00', '"b "  00:01.00', '"c"  00:00.50', "-"),
    );
    expect(Object.keys(backwardErrors)).toEqual(["Anna"]);
    expect(backwardErrors.Anna.row).toBe(4);
    expect(backwardErrors.Anna.message).toContain("Timecodes must not go backwards");
  });
});

describe("formatTimecode", () => {
  test("formats seconds as MM:SS.cc", () => {
    expect(formatTimecode(0)).toBe("00:00.00");
    expect(formatTimecode(65.07)).toBe("01:05.07");
    expect(formatTimecode(9.5)).toBe("00:09.50");
  });

  test("carries a rounded centisecond into the seconds and minutes", () => {
    expect(formatTimecode(59.999)).toBe("01:00.00");
  });
});
