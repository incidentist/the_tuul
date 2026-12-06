// The `timings.txt` format: the lines of every voice in the order of the lyrics, laid out in pages,
// with each line's display period, then its muted period, in its header and footer rows.
// Times are read and written in centiseconds, which is the precision of ASS and KBP.

import { findLastIndex } from "lodash-es";
import { parseLyrics } from "./timing";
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
  Warnings,
} from "./importWarnings";
import {
  TimedSegment,
  clampDisplayPeriods,
  clampMuteBounds,
  fromLyric,
  splitLines,
} from "./timedSegments";
import { LineOrder, lyricsOf, lyricsOrder } from "./timingsLyrics";
import { DEFAULT_VOICE_ID, VoiceId, parseAnnotatedLyrics } from "./voices";

export const TIMINGS_TEXT_VERSION = 4;
// Version 1 has no muted periods, so it reads with every mute bound automatic.
// Versions 1 and 2 have no row breaks.
// Up to version 3, each voice has one section. The version 4 reader reads those sections unchanged.
const READ_VERSIONS = [1, 2, 3, TIMINGS_TEXT_VERSION];
const SIGNATURE = "Toul timings";

const TIME = String.raw`\d{1,3}:[0-5]\d\.\d{2}`;
const VALUE = `(-|${TIME})`;
const QUOTED = String.raw`"((?:[^"\\]|\\.)*)"`;
const SIGNATURE_ROW = new RegExp(`^${SIGNATURE}\\s+(\\d+)$`);
const VOICE_ROW = new RegExp(`^voice\\s+${QUOTED}$`);
const PAGE_ROW = /^page$/;
const BREAK_ROW = /^\|$/;
const BOUND_ROW = new RegExp(`^${VALUE}(?:\\s+${VALUE})?$`);
const SYLLABLE_ROW = new RegExp(`^${QUOTED}(?:\\s+${VALUE})?(?:\\s+${VALUE})?$`);

// The separators that can end a stored segment, whitespace included for segments stored before
// `parseLyrics` read trailing whitespace as a word break.
const SEPARATOR_RUN = /[\s/_|]*$/;

export class TimingsTextError extends Error {
  row: number;

  constructor(row: number, message: string) {
    super(`Row ${row}: ${message}`);
    this.row = row;
  }
}

// Times are centiseconds while parsing, so comparisons are exact.
interface ParsedSyllable {
  text: string;
  start?: number;
  end?: number;
  row: number;
  // The row of the `|` that breaks the line after the syllable.
  breakRow?: number;
}

interface ParsedLine {
  header: number;
  displayStart?: number;
  displayEnd?: number;
  muteStart?: number;
  muteEnd?: number;
  syllables: ParsedSyllable[];
  // A line with no syllables is a spacer, and its neighbours count it.
  spacersBefore?: number;
  spacersAfter?: number;
  timesGoBackwards?: boolean;
}

type ParsedPage = ParsedLine[];

export interface ParsedTimingsText {
  voices: Record<VoiceId, TimedSegment[]>;
  lyricText: string;
  warnings: string[];
}

/**
 * Whether the text starts with the signature, whatever its version.
 * Lyrics and timings are both `.txt`, so this is what tells one from the other.
 */
export function isTimingsText(text: string): boolean {
  const first = text
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .map((row) => stripComment(row).trim())
    .find((row) => row !== "");
  return first !== undefined && SIGNATURE_ROW.test(first);
}

/**
 * Parse a `timings.txt` into each voice's segments.
 * A malformed row throws a `TimingsTextError` that names it.
 * Anything the app can't hold but can recover from is dropped or changed, with a warning.
 * Times that go backwards flag their line for review, since a voice can hold such a line.
 * When `only` is given, any other voice is left out, with a warning.
 */
export function parseTimingsText(input: string, only?: VoiceId[]): ParsedTimingsText {
  const warnings = new Warnings();
  const { pagesByVoice, order } = parseRows(input, "file");
  const voices: Record<VoiceId, TimedSegment[]> = {};
  for (const [voice, pages] of pagesByVoice) {
    if (only && !only.includes(voice)) {
      warnings.add(VOICE_LEFT_OUT);
      continue;
    }
    forEachBackwardTime(pages, (line) => {
      line.timesGoBackwards = true;
      warnings.add(TIMES_WENT_BACKWARDS);
    });
    voices[voice] = voiceSegments(pages, warnings);
  }
  return { voices, lyricText: lyricsOf(voices, order), warnings: warnings.list() };
}

export interface ParsedTimingsDraft {
  voices: Record<VoiceId, TimedSegment[]>;
  lyricText: string;
  warnings: string[];
  // The first `voice` row of each voice.
  // When the default voice has no `voice` row, the default voice gets its first time row instead.
  voiceRows: Record<VoiceId, number>;
  // The error for the first time that goes backwards, in each voice that has one.
  backwardErrors: Record<VoiceId, TimingsTextError>;
}

/**
 * Parse the Edit tab's draft.
 * Times that go backwards are returned rather than thrown,
 * since only the voices changed by the user have to be in order.
 */
export function parseTimingsDraft(input: string): ParsedTimingsDraft {
  const warnings = new Warnings();
  const { pagesByVoice, order, voiceRows } = parseRows(input, "draft");
  const voices: Record<VoiceId, TimedSegment[]> = {};
  const backwardErrors: Record<VoiceId, TimingsTextError> = {};
  for (const [voice, pages] of pagesByVoice) {
    forEachBackwardTime(pages, (_line, row, previous, time) => {
      backwardErrors[voice] ??= backwardTimeError(row, previous, time);
    });
    voices[voice] = voiceSegments(pages, warnings);
  }
  return {
    voices,
    lyricText: lyricsOf(voices, order),
    warnings: warnings.list(),
    voiceRows: Object.fromEntries(voiceRows),
    backwardErrors,
  };
}

function backwardTimeError(row: number, previous: number, time: number): TimingsTextError {
  return new TimingsTextError(
    row,
    `Timecodes must not go backwards: ${formatTimecode(previous / 100)} is followed by ${formatTimecode(time / 100)}.`,
  );
}

/**
 * Give the parsed segments the review flags of the stored segments,
 * since the text can't hold review flags.
 * Each parsed line takes the flags of a stored line with the same text and times,
 * so a moved line keeps its flags, even in another voice.
 * A parsed line without such a stored line takes the flags of the stored line at the same index,
 * for the syllables left unchanged.
 * Text is compared without line breaks, since a moved line can end a page.
 */
export function keepReviewFlags(
  stored: Record<VoiceId, TimedSegment[]>,
  voice: VoiceId,
  parsed: TimedSegment[],
): TimedSegment[] {
  const own = splitLines(stored[voice] ?? []);
  const others = Object.entries(stored)
    .filter(([name]) => name !== voice)
    .flatMap(([, segments]) => splitLines(segments));
  return splitLines(parsed).flatMap((line, k) => {
    const source =
      [own[k], ...own, ...others].find(
        (candidate) =>
          candidate && lineKey(candidate) === lineKey(line) && sameTimings(candidate, line),
      ) ?? own[k];
    return line.map((segment, i) => {
      const { review, text, start, end } = source?.[i] ?? {};
      return review &&
        text !== undefined &&
        withoutBreaks(text) === withoutBreaks(segment.text) &&
        sameTime(start, segment.start) &&
        sameTime(end, segment.end)
        ? { ...segment, review }
        : segment;
    });
  });
}

function sameTime(a?: number, b?: number): boolean {
  return a === undefined || b === undefined ? a === b : Math.round(a * 100) === Math.round(b * 100);
}

function sameTimings(a: TimedSegment[], b: TimedSegment[]): boolean {
  return (
    a.length === b.length &&
    a.every((segment, i) => sameTime(segment.start, b[i].start) && sameTime(segment.end, b[i].end))
  );
}

function lineKey(line: TimedSegment[]): string {
  return withoutBreaks(line.map(({ text }) => text).join(""));
}

function withoutBreaks(text: string): string {
  return text.replace(/\n+$/, "");
}

function voiceSegments(pages: ParsedPage[], warnings: Warnings): TimedSegment[] {
  const displayed = clampDisplayPeriods(toSegments(pages, warnings));
  for (let i = 0; i < displayed.widened; i++) {
    warnings.add(DISPLAY_PERIOD_WIDENED);
  }
  const muted = clampMuteBounds(displayed.segments);
  for (let i = 0; i < muted.clamped; i++) {
    warnings.add(MUTE_PERIOD_WIDENED);
  }
  return muted.segments;
}

interface ParsedRows {
  pagesByVoice: Map<VoiceId, ParsedPage[]>;
  order: LineOrder;
  voiceRows: Map<VoiceId, number>;
}

interface VoiceState {
  pages: ParsedPage[];
  // Whether the voice has a line or a spacer yet.
  sung: boolean;
  // Whether the voice's next line or spacer starts a page.
  pageBreak: boolean;
  // How many lines the voice has so far, not counting spacers.
  lines: number;
}

/**
 * Read the rows into each voice's pages, and the order of the lines across the voices.
 * A `page` row breaks the page of every voice with a line or a spacer above the `page` row,
 * as a blank row does in the lyrics.
 * Pass "file" for a whole `timings.txt`.
 * Pass "draft" for the Edit tab's draft, which has no signature.
 */
function parseRows(input: string, mode: "file" | "draft"): ParsedRows {
  const rows = input.replace(/^\uFEFF/, "").split(/\r?\n/);
  const states = new Map<VoiceId, VoiceState>();
  const voiceRows = new Map<VoiceId, number>();
  const order: LineOrder = [];
  let signed = mode === "draft";
  // A file with a single voice can leave its `voice` row out.
  let voice = DEFAULT_VOICE_ID;
  let line: ParsedLine | undefined;
  let afterFooter = false;

  const stateOf = (name: VoiceId, row: number): VoiceState => {
    let state = states.get(name);
    if (!state) {
      state = { pages: [[]], sung: false, pageBreak: false, lines: 0 };
      states.set(name, state);
      voiceRows.set(name, row);
    }
    return state;
  };
  const requireClosedLine = () => {
    if (line) {
      throw new TimingsTextError(line.header, "This line has no footer.");
    }
  };

  for (let index = 0; index < rows.length; index++) {
    const row = index + 1;
    const content = stripComment(rows[index]).trim();
    if (content === "") {
      continue;
    }
    const followsFooter = afterFooter;
    afterFooter = false;

    if (!signed) {
      const match = content.match(SIGNATURE_ROW);
      if (!match) {
        throw new TimingsTextError(
          row,
          `A timings file starts with "${SIGNATURE} ${TIMINGS_TEXT_VERSION}".`,
        );
      }
      if (!READ_VERSIONS.includes(Number(match[1]))) {
        throw new TimingsTextError(
          row,
          `Version ${match[1]} of the timings format isn't supported.`,
        );
      }
      signed = true;
      continue;
    }

    if (mode === "draft" && SIGNATURE_ROW.test(content)) {
      throw new TimingsTextError(
        row,
        "This is the first row of timings.txt, which the Edit tab leaves out.",
      );
    }

    let match: RegExpMatchArray | null;
    if ((match = content.match(VOICE_ROW))) {
      requireClosedLine();
      const name = unquote(match[1]);
      if (name.trim() === "") {
        throw new TimingsTextError(row, "A voice needs a name.");
      }
      voice = name;
      stateOf(voice, row);
    } else if (PAGE_ROW.test(content)) {
      requireClosedLine();
      for (const state of states.values()) {
        state.pageBreak ||= state.sung;
      }
      order.push("page");
    } else if ((match = content.match(BOUND_ROW))) {
      const state = stateOf(voice, row);
      const [display, mute] = [centiseconds(match[1]), centiseconds(match[2])];
      if (!line) {
        line = { header: row, displayStart: display, muteStart: mute, syllables: [] };
      } else {
        const breakRow = line.syllables[line.syllables.length - 1]?.breakRow;
        if (breakRow !== undefined) {
          throw new TimingsTextError(
            breakRow,
            "A break has to come before a syllable of its line.",
          );
        }
        line.displayEnd = display;
        line.muteEnd = mute;
        if (state.pageBreak) {
          state.pages.push([]);
          state.pageBreak = false;
        }
        state.pages[state.pages.length - 1].push(line);
        state.sung = true;
        if (line.syllables.length > 0) {
          order.push({ voice, line: state.lines++ });
        }
        line = undefined;
        afterFooter = true;
      }
    } else if (BREAK_ROW.test(content)) {
      const previous = line?.syllables[line.syllables.length - 1];
      if (!previous) {
        throw new TimingsTextError(row, "A break has to come after a syllable of its line.");
      }
      previous.breakRow = row;
    } else if ((match = content.match(SYLLABLE_ROW))) {
      if (!line) {
        // The previous line's missing footer took this line's header.
        const hint = followsFooter ? " The line before may be missing its footer." : "";
        throw new TimingsTextError(
          row,
          `A syllable has to be inside a line, between a header and a footer.${hint}`,
        );
      }
      line.syllables.push({
        text: unquote(match[1]),
        start: centiseconds(match[2]),
        end: centiseconds(match[3]),
        row,
      });
    } else {
      throw new TimingsTextError(
        row,
        "This row isn't a voice, a page, a time, a syllable or a break.",
      );
    }
  }

  if (!signed) {
    throw new TimingsTextError(
      1,
      `A timings file starts with "${SIGNATURE} ${TIMINGS_TEXT_VERSION}".`,
    );
  }
  requireClosedLine();
  const pagesByVoice = new Map([...states].map(([name, { pages }]) => [name, pages]));
  return { pagesByVoice, order, voiceRows };
}

/**
 * Visit every time earlier than the one before it, reading starts and ends in file order.
 * An end with no start takes no part, since the renderer ignores it.
 */
function forEachBackwardTime(
  pages: ParsedPage[],
  visit: (line: ParsedLine, row: number, previous: number, time: number) => void,
): void {
  let previous: number | undefined;
  for (const line of pages.flat()) {
    for (const { start, end, row } of line.syllables) {
      if (start === undefined) {
        continue;
      }
      for (const time of end === undefined ? [start] : [start, end]) {
        if (previous !== undefined && time < previous) {
          visit(line, row, previous, time);
        }
        previous = time;
      }
    }
  }
}

interface Syllable {
  word: string;
  wordEnd: boolean;
  breakAfter: boolean;
  start?: number;
  end?: number;
  row: number;
  line: ParsedLine;
  firstOfLine: boolean;
  lastOfLine: boolean;
  lastOfPage: boolean;
}

/**
 * Rebuild a voice's segments, with the separators the structure implies.
 */
function toSegments(pages: ParsedPage[], warnings: Warnings): TimedSegment[] {
  const syllables: Syllable[] = [];
  for (const page of pages) {
    const lines = countSpacers(page, warnings);

    lines.forEach((line, l) => {
      let texts = line.syllables.map(({ text }) => {
        if (/[/_|]/.test(text)) {
          warnings.add(MARKUP_REMOVED);
          return text.replace(/[/_|]/g, "");
        }
        return text;
      });
      if (texts[0].trimStart().startsWith("[")) {
        warnings.add(BRACKETS_REMOVED);
        texts = texts.map((text) => text.replace(/[[\]]/g, ""));
      }

      line.syllables.forEach(({ start, end, row, breakRow }, s) => {
        const text = texts[s];
        const previous = syllables[syllables.length - 1];
        // A leading space ends the previous syllable's word, as in KBP.
        if (previous && /^\s/.test(text)) {
          previous.wordEnd = true;
        }
        syllables.push({
          word: text.trim(),
          wordEnd: /\s$/.test(text),
          breakAfter: breakRow !== undefined,
          start,
          end,
          row,
          line,
          firstOfLine: s === 0,
          lastOfLine: s === line.syllables.length - 1,
          lastOfPage: s === line.syllables.length - 1 && l === lines.length - 1,
        });
      });
    });
  }

  // Textless timings come from events past the end of the lyrics,
  // so they can only follow the last word.
  const lastText = findLastIndex(syllables, ({ word }) => word !== "");
  const misplaced = syllables.findIndex(({ word }, i) => word === "" && i < lastText);
  if (misplaced >= 0) {
    throw new TimingsTextError(
      syllables[misplaced].row,
      "A syllable needs text, unless it comes after the voice's last syllable with text.",
    );
  }

  return syllables.map((syllable, i) => {
    const segment: TimedSegment = { text: syllable.word + separatorOf(syllable, i >= lastText) };
    if (syllable.start !== undefined) {
      segment.start = syllable.start / 100;
    }
    if (syllable.end !== undefined) {
      segment.end = syllable.end / 100;
    }
    if (syllable.line.timesGoBackwards && (segment.start ?? segment.end) !== undefined) {
      segment.review = "moved";
    }
    if (syllable.firstOfLine) {
      const { spacersBefore, spacersAfter } = syllable.line;
      for (const key of ["displayStart", "displayEnd", "muteStart", "muteEnd"] as const) {
        const bound = syllable.line[key];
        if (bound !== undefined) {
          segment[key] = bound / 100;
        }
      }
      if (spacersBefore) {
        segment.spacersBefore = spacersBefore;
      }
      if (spacersAfter) {
        segment.spacersAfter = spacersAfter;
      }
    }
    return segment;
  });
}

/**
 * The page's lines without its spacers, each counted on the line below it,
 * or on the page's last line when it's at the bottom.
 */
function countSpacers(page: ParsedPage, warnings: Warnings): ParsedLine[] {
  const lines = page.filter((line) => line.syllables.length > 0);
  if (lines.length === 0) {
    warnings.add(SPACER_PAGE_DROPPED);
    return [];
  }
  let spacers = 0;
  for (const line of page) {
    if (line.syllables.length > 0) {
      line.spacersBefore = spacers;
      spacers = 0;
      continue;
    }
    if (line.displayStart !== undefined || line.displayEnd !== undefined) {
      warnings.add(SPACER_BOUNDS_DROPPED);
    }
    if (line.muteStart !== undefined || line.muteEnd !== undefined) {
      warnings.add(SPACER_MUTE_DROPPED);
    }
    spacers++;
  }
  lines[lines.length - 1].spacersAfter = spacers;
  return lines;
}

function separatorOf(syllable: Syllable, isLast: boolean): string {
  if (isLast) {
    return "";
  }
  if (syllable.lastOfPage) {
    return "\n\n";
  }
  if (syllable.lastOfLine) {
    return "\n";
  }
  if (syllable.breakAfter) {
    return syllable.wordEnd ? "|" : "/|";
  }
  return syllable.wordEnd ? "_" : "/";
}

interface WrittenLine {
  displayStart?: number;
  displayEnd?: number;
  muteStart?: number;
  muteEnd?: number;
  spacersBefore?: number;
  spacersAfter?: number;
  syllables: { text: string; start?: number; end?: number; breakAfter: boolean }[];
}

/**
 * Write the voices named by the lyrics as a `timings.txt`.
 */
export function writeTimingsText(
  byVoice: Record<VoiceId, TimedSegment[]>,
  lyricText: string,
): string {
  const rows = joinBlocks(voiceBlocks(byVoice, lyricText, true));
  return (
    [`${SIGNATURE} ${TIMINGS_TEXT_VERSION}`, ...(rows.length > 0 ? ["", ...rows] : [])].join("\n") +
    "\n"
  );
}

/**
 * Write the Edit tab's draft: the `timings.txt` without its signature.
 * When the default voice is the only voice, as in lyrics without tags,
 * the draft has no `voice` row either.
 */
export function writeTimingsDraft(
  byVoice: Record<VoiceId, TimedSegment[]>,
  lyricText: string,
): string {
  const rows = joinBlocks(voiceBlocks(byVoice, lyricText, false));
  return rows.length > 0 ? rows.join("\n") + "\n" : "";
}

/**
 * Write one voice's pages, without a `voice` row.
 */
export function writeVoiceTimingsText(segments: TimedSegment[]): string {
  const rows = joinBlocks(sectionBlocks(DEFAULT_VOICE_ID, segments, false));
  return rows.length > 0 ? rows.join("\n") + "\n" : "";
}

// A `voice` row, a `page` row, or the rows of a line or a spacer.
type Block = string[];

function joinBlocks(blocks: Block[]): string[] {
  return blocks.flatMap((block, i) => (i > 0 ? ["", ...block] : block));
}

/**
 * Lay out the voices named by the lyrics, with the voices' lines in the order of the lyrics.
 * Timings can be tapped before there are lyrics, so without lyrics every timed voice is written.
 * A voice whose lines would read back differently, such as a voice out of step with its lyrics,
 * gets a section of its own after the other voices, so that nothing is lost.
 * `inFile` is true for a whole `timings.txt`, and false for the Edit tab's draft.
 */
function voiceBlocks(
  byVoice: Record<VoiceId, TimedSegment[]>,
  lyricText: string,
  inFile: boolean,
): Block[] {
  const { voices, lyricTextByVoice } = parseAnnotatedLyrics(lyricText);
  const named = (written: VoiceId[]) =>
    inFile || written.length !== 1 || written[0] !== DEFAULT_VOICE_ID;
  if (voices.length === 0) {
    const timed = Object.keys(byVoice).filter((voice) =>
      byVoice[voice].some(({ start }) => start !== undefined),
    );
    return timed.flatMap((voice) => sectionBlocks(voice, byVoice[voice], named(timed)));
  }

  // A voice without segments is written untimed,
  // or the lyrics read back from the file would be missing the voice's lines.
  const segments = Object.fromEntries(
    voices.map((voice) => [
      voice,
      byVoice[voice] ?? parseLyrics(lyricTextByVoice[voice] ?? "", true).map(fromLyric),
    ]),
  );
  const order = lyricsOrder(lyricText);
  const interleaved = interleavedBlocks(segments, order, voices, named(voices));
  const { pagesByVoice } = parseRows(joinBlocks(interleaved).join("\n"), "draft");
  const apart = voices.filter((voice) => {
    const read = toSegments(pagesByVoice.get(voice) ?? [], new Warnings());
    return !sameLayout(read, segments[voice]);
  });
  if (apart.length === 0) {
    return interleaved;
  }
  return [
    ...interleavedBlocks(
      segments,
      order,
      voices.filter((voice) => !apart.includes(voice)),
      named(voices),
    ),
    ...apart.flatMap((voice) => sectionBlocks(voice, segments[voice], named(voices))),
  ];
}

/**
 * Write the given voices' lines in the order of the lyrics.
 * A `voice` row goes before a `page` row, so that a single voice is written as in version 3.
 */
function interleavedBlocks(
  segments: Record<VoiceId, TimedSegment[]>,
  order: LineOrder,
  voices: VoiceId[],
  named: boolean,
): Block[] {
  const linesByVoice = new Map(
    voices.map((voice) => [
      voice,
      toPages(segments[voice]).flatMap((page) =>
        page.map((line, l) => ({ line, lastOfPage: l === page.length - 1 })),
      ),
    ]),
  );
  const blocks: Block[] = [];
  let current: VoiceId | undefined;
  let pageBreak = true;
  for (const item of order) {
    if (item === "page") {
      pageBreak = true;
      continue;
    }
    const entry = linesByVoice.get(item.voice)?.[item.line];
    if (!entry) {
      continue;
    }
    if (named && item.voice !== current) {
      blocks.push([`voice ${quote(item.voice)}`]);
    }
    current = item.voice;
    if (pageBreak) {
      blocks.push(["page"]);
      pageBreak = false;
    }
    blocks.push(...lineBlocks(entry.line, entry.lastOfPage));
  }
  return blocks;
}

/**
 * Write a voice's pages in a section of their own, as versions 1 to 3 wrote every voice.
 */
function sectionBlocks(voice: VoiceId, segments: TimedSegment[], named: boolean): Block[] {
  return [
    ...(named ? [[`voice ${quote(voice)}`]] : []),
    ...toPages(segments).flatMap((page) => [
      ["page"],
      ...page.flatMap((line, l) => lineBlocks(line, l === page.length - 1)),
    ]),
  ];
}

/**
 * Write a line with its spacers.
 * A spacer is a header followed directly by its footer, with no display period.
 */
function lineBlocks(line: WrittenLine, lastOfPage: boolean): Block[] {
  const spacers = (count: number | undefined) =>
    Array.from({ length: count ?? 0 }, () => ["-", "-"]);
  return [
    ...spacers(line.spacersBefore),
    lineRows(line),
    ...(lastOfPage ? spacers(line.spacersAfter) : []),
  ];
}

function sameLayout(a: TimedSegment[], b: TimedSegment[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (segment, i) =>
        segment.text === b[i].text &&
        (segment.spacersBefore ?? 0) === (b[i].spacersBefore ?? 0) &&
        (segment.spacersAfter ?? 0) === (b[i].spacersAfter ?? 0),
    )
  );
}

type Break = "page" | "line" | "word" | "split" | "none";

function breakOf(separators: string): Break {
  const newlines = separators.split("\n").length - 1;
  if (newlines > 1) {
    return "page";
  }
  if (newlines === 1) {
    return "line";
  }
  // A row break alone is a word break too.
  const wordBreak = /[\s_]/.test(separators) || /^\|+$/.test(separators);
  return wordBreak ? "word" : "split";
}

/**
 * Lay a voice's segments out in pages and lines.
 * Segments stored before `parseLyrics` collapsed its separators are written as what they draw.
 */
function toPages(segments: TimedSegment[]): WrittenLine[][] {
  const parts = segments.map((segment) => {
    const separators = (segment.text.match(SEPARATOR_RUN) as RegExpMatchArray)[0];
    const word = segment.text.slice(0, segment.text.length - separators.length).trim();
    return { segment, word, separators };
  });

  // An empty segment before the last word draws nothing, and the parser would reject it.
  // It's left out with its timing, and its break goes to the segment before it.
  const lastText = findLastIndex(parts, ({ word }) => word !== "");
  const kept: typeof parts = [];
  parts.forEach((part, i) => {
    if (part.word === "" && i < lastText) {
      if (kept.length > 0) {
        kept[kept.length - 1].separators += part.separators;
      }
      return;
    }
    kept.push({ ...part });
  });

  const lastKeptText = findLastIndex(kept, ({ word }) => word !== "");
  const pages: WrittenLine[][] = [[]];
  let line: WrittenLine | undefined;
  kept.forEach(({ segment, word, separators }, i) => {
    if (!line) {
      const { displayStart, displayEnd, muteStart, muteEnd, spacersBefore, spacersAfter } = segment;
      line = {
        displayStart,
        displayEnd,
        muteStart,
        muteEnd,
        spacersBefore,
        spacersAfter,
        syllables: [],
      };
    }
    const kind: Break = i >= lastKeptText ? "none" : breakOf(separators);
    line.syllables.push({
      text: kind === "word" ? `${word} ` : word,
      start: segment.start,
      end: segment.end,
      breakAfter: (kind === "word" || kind === "split") && separators.includes("|"),
    });
    if (kind === "line" || kind === "page") {
      pages[pages.length - 1].push(line);
      line = undefined;
    }
    if (kind === "page") {
      pages.push([]);
    }
  });
  if (line) {
    pages[pages.length - 1].push(line);
  }
  return pages.filter((page) => page.length > 0);
}

/**
 * The times start in one column per line, so a one-syllable edit doesn't realign its neighbours.
 */
function lineRows(line: WrittenLine): string[] {
  const quoted = line.syllables.map(({ text }) => quote(text));
  const column = Math.max(...quoted.map(width)) + 2;
  const syllableRows = line.syllables.map(({ start, end }, i) => {
    const values =
      end !== undefined
        ? [boundText(start), formatTimecode(end)]
        : start !== undefined
          ? [formatTimecode(start)]
          : [];
    if (values.length === 0) {
      return quoted[i];
    }
    return quoted[i] + " ".repeat(column - width(quoted[i])) + values.join("  ");
  });
  return [
    boundRow(line.displayStart, line.muteStart),
    ...syllableRows.flatMap((row, i) => (line.syllables[i].breakAfter ? [row, "|"] : [row])),
    boundRow(line.displayEnd, line.muteEnd),
  ];
}

/**
 * A header or footer row: the display bound, then the mute bound, which is left out when it's
 * automatic.
 */
function boundRow(display: number | undefined, mute: number | undefined): string {
  return mute === undefined ? boundText(display) : `${boundText(display)}  ${formatTimecode(mute)}`;
}

export function formatTimecode(seconds: number): string {
  const totalCs = Math.max(0, Math.round(seconds * 100));
  const cc = totalCs % 100;
  const totalSec = (totalCs - cc) / 100;
  const ss = totalSec % 60;
  const mm = (totalSec - ss) / 60;
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${pad(mm)}:${pad(ss)}.${pad(cc)}`;
}

function boundText(time: number | undefined): string {
  return time === undefined ? "-" : formatTimecode(time);
}

function width(text: string): number {
  return [...text].length;
}

function centiseconds(value: string | undefined): number | undefined {
  if (value === undefined || value === "-") {
    return undefined;
  }
  const [minutes, rest] = value.split(":");
  const [seconds, hundredths] = rest.split(".");
  return (Number(minutes) * 60 + Number(seconds)) * 100 + Number(hundredths);
}

function quote(text: string): string {
  return `"${text.replace(/[\\"]/g, "\\$&")}"`;
}

/**
 * Only `\"` and `\\` are escapes. A backslash before any other character is kept as it is.
 */
function unquote(text: string): string {
  return text.replace(/\\(["\\])/g, "$1");
}

/**
 * A `#` starts a comment outside quotes only.
 */
function stripComment(row: string): string {
  let quoted = false;
  for (let i = 0; i < row.length; i++) {
    const char = row[i];
    if (quoted && char === "\\") {
      i++;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "#" && !quoted) {
      return row.slice(0, i);
    }
  }
  return row;
}
