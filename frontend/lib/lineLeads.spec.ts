import { describe, expect, it } from "vitest";
import { minimumLead, typicalSyllable } from "./lineLeads";
import { LyricSegment, LyricsLine, LyricsScreen } from "./timing";

const screen = (...segments: LyricSegment[]) => new LyricsScreen([new LyricsLine(segments)]);

describe("typicalSyllable", () => {
  it("is the median syllable over every voice, count-ins left out", () => {
    const first = screen(
      new LyricSegment("•", 0, 2, true),
      new LyricSegment("a", 2, 3),
      new LyricSegment("b", 3, 3.5),
    );
    const second = screen(new LyricSegment("c", 5, 5.25));

    expect(typicalSyllable([[first], [second]])).toBe(0.5);
  });

  it("counts the two halves of a syllable split by a row break as one syllable", () => {
    const half = new LyricSegment("lo", 1, 1.5);
    half.rowStart = "wrapInSyllable";
    const split = screen(
      new LyricSegment("hel", 0.5, 1),
      half,
      new LyricSegment("a", 2, 2.25),
      new LyricSegment("b", 3, 3.25),
    );

    expect(typicalSyllable([[split]])).toBe(0.25);
  });

  it("leaves out a syllable that ends no later than it starts", () => {
    const backwards = screen(new LyricSegment("a", 1, 2), new LyricSegment("b", 3, 2.5));

    expect(typicalSyllable([[backwards]])).toBe(1);
  });
});

describe("minimumLead", () => {
  it("is six typical syllables", () => {
    const quarters = screen(new LyricSegment("a", 0, 0.25), new LyricSegment("b", 0.25, 0.5));

    expect(minimumLead([[quarters]])).toBe(1.5);
  });

  it("is zero without a timed syllable", () => {
    expect(minimumLead([[]])).toBe(0);
  });
});
