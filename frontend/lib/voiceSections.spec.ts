import { describe, expect, it } from "vitest";
import { TimedSegment } from "./timedSegments";
import { TimingsTextError } from "./timingsText";
import {
  LAYOUT_IN_LYRICS,
  NOT_IN_LYRICS_HERE,
  REPEATED_LINE,
  applyVoiceSections,
  type SectionRows,
} from "./voiceSections";

type ByVoice = Record<string, TimedSegment[]>;

// The editor rows don't matter here, except the ones an error names.
const rows: SectionRows = {
  lineRows: { a: [11, 12, 13], b: [21, 22, 23] },
  voiceRows: { a: 1, b: 2 },
};

function errorOf(apply: () => unknown): Error {
  try {
    apply();
  } catch (e) {
    return e as Error;
  }
  throw new Error("Nothing was thrown");
}

describe("applyVoiceSections", () => {
  const twoLines = "[a]\nla\nlo\n\n[b]\nmi";
  const stored: ByVoice = {
    a: [
      { text: "la\n", start: 1 },
      { text: "lo", start: 2, review: "doubtful" },
    ],
    b: [{ text: "mi", start: 3 }],
  };

  it("applies new times without touching the lyrics", () => {
    const sections = { ...stored, b: [{ text: "mi", start: 3.5 }] };

    expect(applyVoiceSections(twoLines, stored, sections, rows)).toEqual({
      lyricText: twoLines,
      segmentsByVoice: sections,
      warnings: [],
    });
  });

  it("moves a line to another voice by changing its tag, with its times and flags", () => {
    const sections: ByVoice = {
      a: [{ text: "la", start: 1 }],
      b: [
        { text: "lo\n\n", start: 2 },
        { text: "mi", start: 3 },
      ],
    };

    expect(applyVoiceSections(twoLines, stored, sections, rows)).toEqual({
      lyricText: "[a]\nla\n[b]\nlo\n\n[b]\nmi",
      segmentsByVoice: {
        a: [{ text: "la", start: 1 }],
        b: [
          { text: "lo\n\n", start: 2, review: "doubtful" },
          { text: "mi", start: 3 },
        ],
      },
      warnings: [],
    });
  });

  it("rewrites the tag of a block that moves whole", () => {
    const lyrics = "[a]\nla\n\n[a]\nlo\n\n[b]\nmi";
    const before: ByVoice = { a: [{ text: "la\n\n", start: 1 }, stored.a[1]], b: stored.b };
    const sections: ByVoice = {
      a: [{ text: "la", start: 1 }],
      b: [
        { text: "lo\n\n", start: 2 },
        { text: "mi", start: 3 },
      ],
    };

    expect(applyVoiceSections(lyrics, before, sections, rows).lyricText).toBe(
      "[a]\nla\n\n[b]\nlo\n\n[b]\nmi",
    );
  });

  it("gives a line copied to another voice to both", () => {
    const lyrics = "[a]\nla\n\n[b]\nmi";
    const before: ByVoice = { a: [{ text: "la", start: 1 }], b: stored.b };
    const sections: ByVoice = {
      a: before.a,
      b: [
        { text: "la\n\n", start: 1 },
        { text: "mi", start: 3 },
      ],
    };

    const edit = applyVoiceSections(lyrics, before, sections, rows);
    expect(edit.lyricText).toBe("[a+b]\nla\n\n[b]\nmi");
    expect(edit.segmentsByVoice.b[0]).toEqual({ text: "la\n\n", start: 1 });
  });

  it("tells repeated lines apart by the times they kept", () => {
    const lyrics = "[a]\nla\nmi\nla\n\n[b]\nlo";
    const before: ByVoice = {
      a: [
        { text: "la\n", start: 1 },
        { text: "mi\n", start: 2 },
        { text: "la", start: 3 },
      ],
      b: [{ text: "lo", start: 5 }],
    };
    const sections: ByVoice = {
      a: [
        { text: "la\n", start: 1 },
        { text: "mi", start: 2 },
      ],
      b: [
        { text: "la\n\n", start: 3 },
        { text: "lo", start: 5 },
      ],
    };

    expect(applyVoiceSections(lyrics, before, sections, rows).lyricText).toBe(
      "[a]\nla\nmi\n[b]\nla\n\n[b]\nlo",
    );

    const retimed = { ...sections, b: [{ text: "la\n\n", start: 4 }, sections.b[1]] };
    const error = errorOf(() => applyVoiceSections(lyrics, before, retimed, rows));
    expect(error).toBeInstanceOf(TimingsTextError);
    expect(error.message).toBe(`Row 21: ${REPEATED_LINE}`);
  });

  it("names the row of a line whose words aren't in the lyrics there", () => {
    const sections = { ...stored, b: [{ text: "mu", start: 3 }] };

    expect(errorOf(() => applyVoiceSections(twoLines, stored, sections, rows)).message).toBe(
      `Row 21: ${NOT_IN_LYRICS_HERE}`,
    );
  });

  it("refuses to drop a line from every voice", () => {
    const sections = { ...stored, a: [{ text: "la", start: 1 }] };

    expect(errorOf(() => applyVoiceSections(twoLines, stored, sections, rows)).message).toContain(
      'The line "lo" would leave every voice.',
    );
  });

  it("refuses a page break that no moved line brings", () => {
    const sections = { ...stored, a: [{ text: "la\n\n", start: 1 }, stored.a[1]] };

    expect(errorOf(() => applyVoiceSections(twoLines, stored, sections, rows)).message).toBe(
      LAYOUT_IN_LYRICS,
    );
  });

  it("moves a spacer with its line, and lets a voice lose every line", () => {
    const lyrics = "[a]\nla\n/\n\n[b]\nmi";
    const before: ByVoice = { a: [{ text: "la", start: 1, spacersAfter: 1 }], b: stored.b };
    const sections: ByVoice = {
      a: [],
      b: [
        { text: "la\n\n", start: 1, spacersAfter: 1 },
        { text: "mi", start: 3 },
      ],
    };

    const edit = applyVoiceSections(lyrics, before, sections, rows);
    expect(edit.lyricText).toBe("[b]\nla\n/\n\n[b]\nmi");
    expect(edit.segmentsByVoice.a).toEqual([]);
    expect(edit.segmentsByVoice.b[0]).toEqual({ text: "la\n\n", start: 1, spacersAfter: 1 });
  });

  it("only takes the voices of the lyrics, one section each", () => {
    const extra = { ...stored, c: [] };
    expect(errorOf(() => applyVoiceSections(twoLines, stored, extra, rows)).message).toContain(
      'The lyrics have no voice "c".',
    );
    expect(
      errorOf(() => applyVoiceSections(twoLines, stored, { a: stored.a }, rows)).message,
    ).toContain('The voice "b" has no section.');
  });
});
