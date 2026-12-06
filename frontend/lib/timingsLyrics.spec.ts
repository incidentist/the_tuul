import { describe, it, expect } from "vitest";
import { lyricsMatch, lyricsOf, lyricsOrder } from "./timingsLyrics";
import { parseTimingsText, writeTimingsText } from "./timingsText";
import { parseAnnotatedLyrics } from "./voices";
import { parseLyrics } from "./timing";
import { fromLyric } from "./timedSegments";

function timed(lyrics: string) {
  const { lyricTextByVoice } = parseAnnotatedLyrics(lyrics);
  return Object.fromEntries(
    Object.entries(lyricTextByVoice).map(([voice, text]) => [
      voice,
      parseLyrics(text, true).map((segment, i) => ({ ...fromLyric(segment), start: i + 1 })),
    ]),
  );
}

const standard = (lyrics: string) => lyricsOf(timed(lyrics), lyricsOrder(lyrics));

describe("lyricsOrder", () => {
  it("gives each voice's lines in the order of the lyrics, with the page breaks", () => {
    expect(lyricsOrder("[Anna] ka\n/\n[Ben] lu\n\n[Anna] so")).toEqual([
      { voice: "Anna", line: 0 },
      { voice: "Ben", line: 0 },
      "page",
      { voice: "Anna", line: 1 },
    ]);
  });

  it("gives a line to each voice of a tag, in the order of the voices' first appearance", () => {
    expect(lyricsOrder("[Anna] ka\n[Ben] lu\n[Ben+Anna] so")).toEqual([
      { voice: "Anna", line: 0 },
      { voice: "Ben", line: 0 },
      { voice: "Anna", line: 1 },
      { voice: "Ben", line: 1 },
    ]);
  });
});

describe("lyricsOf", () => {
  it("gives back lyrics that cut into the same segments", () => {
    const voices = timed("ka/den_lu\nso ta\n\nve_lo");
    expect(lyricsMatch(standard("ka/den_lu\nso ta\n\nve_lo"), voices)).toBe(true);
  });

  it("writes the default voice alone as joinLyrics does, with no tag", () => {
    expect(standard("/\nka den\n\nlu \n/")).toBe("/\nka den\n\nlu\n/");
  });

  it("tags each run of a voice's lines when there is more than one voice", () => {
    expect(standard("[Anna] ka_den\nso\n[Ben] lu so\n[Anna] ve")).toBe(
      "[Anna]\nka_den\nso\n[Ben]\nlu so\n[Anna]\nve",
    );
  });

  it("merges copies of a line that follow each other into one row tagged with the copies' voices", () => {
    expect(standard("[Anna] ka\n[Ben] ka\n[Anna] lu")).toBe("[Anna+Ben]\nka\n[Anna]\nlu");
  });

  it("doesn't merge a copy into a row that already has the copy's voice", () => {
    expect(standard("[Anna] ka\n[Ben] ka\n[Anna] ka")).toBe("[Anna+Ben]\nka\n[Anna]\nka");
  });

  it("keeps copies apart across a page break", () => {
    expect(standard("[Anna] ka\n\n[Ben] ka")).toBe("[Anna]\nka\n\n[Ben]\nka");
  });

  it("merges copies of a spacer, and copies of a line with its spacers", () => {
    expect(standard("[Anna] ka\n[Anna+Ben] /\n[Ben] lu")).toBe(
      "[Anna]\nka\n[Anna+Ben]\n/\n[Ben]\nlu",
    );
    expect(standard("[Anna+Ben]\nka\n/\n\nlu")).toBe("[Anna+Ben]\nka\n/\n\nlu");
  });

  it("keeps the order of the voices in a merged tag", () => {
    expect(parseAnnotatedLyrics(standard("[Ben] ka\n[Anna] ka")).voices).toEqual(["Ben", "Anna"]);
  });

  it("reads back what a timings.txt file was written from", () => {
    const lyrics = "[Anna] ka/den_lu\n[Ben] so\n[Anna] ve";
    const voices = timed(lyrics);
    const { voices: read, lyricText } = parseTimingsText(writeTimingsText(voices, lyrics));
    expect(lyricsMatch(lyricText, voices)).toBe(true);
    expect(lyricsMatch(lyricText, read)).toBe(true);
  });
});

describe("lyricsMatch", () => {
  it("matches lyrics that only differ in formatting", () => {
    expect(lyricsMatch("ka__den\n\n\nlu\n", timed("ka_den\n\nlu"))).toBe(true);
  });

  it("tells a changed word apart", () => {
    expect(lyricsMatch("ka_den\nlo", timed("ka_den\nlu"))).toBe(false);
  });

  it("tells a split syllable apart", () => {
    expect(lyricsMatch("ka/den", timed("kaden"))).toBe(false);
  });

  it("tells another voice apart", () => {
    expect(lyricsMatch("[Anna] ka", timed("ka"))).toBe(false);
  });

  it("ignores a voice the lyrics don't name", () => {
    expect(lyricsMatch("[Anna] ka", timed("[Anna] ka\n[Ben] lu"))).toBe(true);
  });

  it("tells a voice the file doesn't hold apart", () => {
    expect(lyricsMatch("[Anna] ka\n[Ben] lu", timed("[Anna] ka"))).toBe(false);
  });

  it("doesn't match empty lyrics to a file with voices", () => {
    expect(lyricsMatch("", timed("ka"))).toBe(false);
  });
});
