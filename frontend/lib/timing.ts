import {
  LYRIC_MARKERS,
  SUBTITLE_CANVAS,
  GLYPH_BLOCK_RATIO,
  DEFAULT_COUNT_IN_MODE,
  DEFAULT_COUNT_IN_TEXT,
  DEFAULT_COUNT_IN_THRESHOLD,
  DEFAULT_COUNT_IN_DURATION,
  DEFAULT_DYNAMIC_COUNT_INS,
  DEFAULT_INSTRUMENTAL_THRESHOLD,
  DEFAULT_LINE_SPACING,
  DEFAULT_TOP_MARGIN,
  DEFAULT_OUTLINE_WIDTH,
  TITLE_SCREEN_DURATION,
  appName,
} from "@/constants";
import {
  addQuickStartCountIn,
  addGapCountIns,
  addOverlappingCountIns,
  addTitleScreen,
  addInstrumentalScreens,
  addSharedInstrumentalScreens,
  addIntroInstrumentalScreen,
  applyStoredDisplayPeriods,
  displayQuickLinesEarly,
  deferScreenStarts,
  delaySong,
  earliestStoredStart,
  endTitleScreenBy,
  fitInstrumentalScreens,
  makeRoomForTitleScreen,
  placeStaggeredScreens,
  quickStartDelay,
  showLinesByTheirStart,
  titleScreenDelay,
  unstagger,
} from "./adjustments";
import {
  endTrailingTimesAtLeads,
  fadeInstrumentalScreens,
  fadeLines,
  giveWayToStoredPeriods,
  songOffset,
} from "./screenSlots";
import { withFallbackFonts } from "./fonts";
import { wrapScreens } from "./lineRows";
import { minimumLead } from "./lineLeads";
import { FontLibrary } from "./textWidth";
import {
  applyVoiceStyle,
  defaultEffectColor,
  outlineDrawn,
  shadowDrawn,
  VoiceStyleOverride,
} from "./voiceStyle";
import { isEqual, map, method, isNumber, range, sortBy, sum } from "lodash-es";
import { default as BuefyColor } from "buefy/src/utils/color";
import type { RowStart, Scene, SceneLine, ScreenKind, SyllableKind } from "./scene";
// This import must stay type-only,
// because timedSegments imports parseLyrics from here at runtime.
import type { TimedSegment } from "./timedSegments";

// "mkv" also carries the vocals and the original mix as extra audio tracks.
export const OUTPUT_FORMATS = ["mp4", "mkv"] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

// Every size is 16:9, so libass scales the subtitle canvas evenly.
export const RESOLUTIONS = {
  "720p": { width: 1280, height: 720 },
  "1080p": { width: 1920, height: 1080 },
} as const;
export type Resolution = keyof typeof RESOLUTIONS;

export const FRAME_RATES = [20, 30] as const;
export type FrameRate = (typeof FRAME_RATES)[number];

export const RENDER_QUALITIES = ["standard", "high"] as const;
export type RenderQuality = (typeof RENDER_QUALITIES)[number];

// How the sung syllables change color: swept across or switched at once, syllable by syllable
// or word by word, or not at all.
export const HIGHLIGHT_MODES = ["sweep", "instant", "word-sweep", "word-instant", "none"] as const;
export type HighlightMode = (typeof HIGHLIGHT_MODES)[number];
export const DEFAULT_HIGHLIGHT_MODE: HighlightMode = "sweep";

// Fill covers the frame and crops what overflows. Fit shows the whole background, with bars in the
// background color.
export const BACKGROUND_FITS = ["fill", "fit"] as const;
export type BackgroundFit = (typeof BACKGROUND_FITS)[number];

export const DEFAULT_RESOLUTION: Resolution = "720p";
export const DEFAULT_FRAME_RATE: FrameRate = 30;
export const DEFAULT_RENDER_QUALITY: RenderQuality = "standard";

// Which gaps get a count-in: none at all, only the gap before a screen's first line, or
// the gap before any line.
export const COUNT_IN_MODES = ["none", "screen", "line"] as const;
export type CountInMode = (typeof COUNT_IN_MODES)[number];

export interface KaraokeOptions {
  addTitleScreen: boolean;
  // In seconds, from the start of the video.
  titleScreenDuration?: number;
  // When this is off, the title screen stays blank, for a background that shows its own title.
  showTitle?: boolean;
  // The thickness of the line between the title and the artist, in pixels on the subtitle canvas.
  // Zero turns it off.
  titleSeparatorThickness?: number;
  // The fields left out take the lyrics' own.
  titleStyle?: VoiceStyleOverride;
  // The fields left out take the title's own.
  artistStyle?: VoiceStyleOverride;
  countInMode: CountInMode;
  // Dynamic count-ins draw blocks when this is blank.
  countInText: string;
  // Split countInText into marks, fewer for a shorter gap,
  // instead of showing it whole for countInDuration.
  // Also changes countInThreshold from the gap a line needs to earn a count-in
  // into the gap that earns a full one.
  dynamicCountIns: boolean;
  countInThreshold: number;
  countInDuration: number;
  // The shortest gap between screens, in seconds, that gets an instrumental screen. Zero turns them off.
  instrumentalThreshold: number;
  addStaggeredLines: boolean;
  // Sweep when left out.
  highlightMode?: HighlightMode;
  // When this is off, every line follows the automatic rules, but the stored periods are kept.
  useStoredDisplayPeriods: boolean;
  useBackground: boolean;
  backgroundFit: BackgroundFit;
  outputFormat: OutputFormat;
  resolution: Resolution;
  frameRate: FrameRate;
  quality: RenderQuality;
  verticalAlignment: VerticalAlignment;
  // From one line's top to the next, as a multiple of the font size.
  lineSpacing: number;
  // Above the first line when the lyrics are aligned to the top, as a multiple of the font size.
  topMargin: number;
  outlineWidth: number;
  // Negative offsets cast the shadow left or up.
  shadowX: number;
  shadowY: number;
  font: {
    size: number;
    name: string;
    bold?: boolean;
    italic?: boolean;
  };
  color: {
    background: BuefyColor;
    primary: BuefyColor;
    secondary: BuefyColor;
    // Null while the outline has no width.
    outline: BuefyColor | null;
    // Null while both shadow offsets are zero.
    shadow: BuefyColor | null;
  };
}

export enum VerticalAlignment {
  Top,
  Middle,
  Bottom,
}

export const DEFAULT_KARAOKE_OPTIONS: KaraokeOptions = {
  addTitleScreen: true,
  titleScreenDuration: TITLE_SCREEN_DURATION,
  showTitle: true,
  titleSeparatorThickness: 0,
  titleStyle: {},
  artistStyle: {},
  countInMode: DEFAULT_COUNT_IN_MODE,
  countInText: DEFAULT_COUNT_IN_TEXT,
  dynamicCountIns: DEFAULT_DYNAMIC_COUNT_INS,
  countInThreshold: DEFAULT_COUNT_IN_THRESHOLD,
  countInDuration: DEFAULT_COUNT_IN_DURATION,
  instrumentalThreshold: DEFAULT_INSTRUMENTAL_THRESHOLD,
  addStaggeredLines: true,
  highlightMode: DEFAULT_HIGHLIGHT_MODE,
  useStoredDisplayPeriods: true,
  useBackground: false,
  backgroundFit: "fill",
  outputFormat: "mp4",
  resolution: DEFAULT_RESOLUTION,
  frameRate: DEFAULT_FRAME_RATE,
  quality: DEFAULT_RENDER_QUALITY,
  verticalAlignment: VerticalAlignment.Middle,
  lineSpacing: DEFAULT_LINE_SPACING,
  topMargin: DEFAULT_TOP_MARGIN,
  outlineWidth: DEFAULT_OUTLINE_WIDTH,
  shadowX: 0,
  shadowY: 0,
  font: {
    size: 20,
    name: "Arial Narrow",
  },
  color: {
    background: BuefyColor.parse("black"),
    primary: BuefyColor.parse("#FF00FF"),
    secondary: BuefyColor.parse("#00FFFF"),
    outline: BuefyColor.parse("black"),
    shadow: null,
  },
};

export interface Segment {
  text: string;
  // Blank spacer lines above the line, which hold a slot on the page but draw nothing.
  // Only read on a line's first segment.
  spacersBefore?: number;
  // Spacers below the line. Only read on the first segment of a page's last line.
  spacersAfter?: number;
}

// The fields of a Dialogue event, in the order the [Events] Format line lists them.
const EVENT_FIELDS = [
  "Layer",
  "Start",
  "End",
  "Style",
  "Name",
  "MarginL",
  "MarginR",
  "MarginV",
  "Effect",
  "Text",
] as const;

export const LYRICS_LAYER = 0;

//
// ASS Formatting helpers
//

type Color = [number, number, number, number]; // RGBA?
type Seconds = number;

function toHex(n: number) {
  return n.toString(16).toUpperCase().padStart(2, "0");
}

function colorToString(color: Color): string {
  // ASS color format is AABBGGRR for some reason, and alpha 0 is opaque
  return "&H" + color.map(toHex).reverse().join("");
}

/**
 * Seconds to whole centiseconds, the precision of ASS.
 * Durations subtract two of these rather than flooring the difference,
 * where float error turns 2.12 s into 211.99999 cs and loses one.
 */
function toCentiseconds(seconds: number): number {
  return Math.round(seconds * 100);
}

export function floatToTimecode(t: number): string {
  // Format t (seconds) as HH:MM:SS.cc. Every field is derived from one rounded centisecond count:
  // rounding the fraction on its own drops the carry at .995 and up, which silently shifts the
  // timecode a second earlier.
  const totalCentiseconds = Math.round(t * 100);
  const centiseconds = totalCentiseconds % 100;
  const totalSeconds = (totalCentiseconds - centiseconds) / 100;
  const timecodeParts = [
    Math.floor(totalSeconds / 3600).toString(),
    Math.floor((totalSeconds / 60) % 60)
      .toString()
      .padStart(2, "0"),
    [
      (totalSeconds % 60).toString().padStart(2, "0"),
      centiseconds.toString().padStart(2, "0"),
    ].join("."),
  ];
  return timecodeParts.join(":");
}

//
// Lyric classes
//

// A segment's text, then the run of separators that ends it.
const SEGMENT_PATTERN = /([^\n/_|]*)([\n/_|]*)/g;

/**
 * Parse marked up lyrics into segments.
 * Line breaks separate segments, and blank lines separate screens.
 * Underscores separate segments on word boundaries within a line.
 * Sla/shes separate segments within a word.
 * A `|` breaks the line into rows on screen at a word boundary, and `/|` within a word.
 *
 * A run of separators counts as its strongest one,
 * and a segment of whitespace joins the run around it.
 * So `foo_\n` ends a line rather than drawing the underscore,
 * and several blank lines are a single screen break.
 * Whitespace at the end of a segment is a word break,
 * and the last segment has no separator.
 *
 * A line holding only `/` is a blank spacer line, counted on the line below it,
 * or on the line above it at the bottom of a page.
 */
export function parseLyrics(lyricsText: string, includeMarkup: boolean = false): Segment[] {
  const segments: { text: string; separators: string }[] = [];
  let leading = "";
  for (const [, body, separators] of lyricsText.matchAll(SEGMENT_PATTERN)) {
    const text = body.trim();
    const run = /\s$/.test(body) ? "_" + separators : separators;
    if (text !== "") {
      segments.push({ text, separators: run });
    } else if (segments.length > 0) {
      segments[segments.length - 1].separators += run;
    } else {
      leading += run;
    }
  }
  const parsed: Segment[] = segments.map(({ text, separators }, i) => ({
    text: i === segments.length - 1 ? text : text + strongestSeparator(separators, includeMarkup),
  }));
  countSpacers(
    parsed,
    leading,
    segments.map(({ separators }) => separators),
  );
  return parsed;
}

/**
 * The lyric text that `parseLyrics` reads back into these segments, spacers included.
 */
export function joinLyrics(segments: Segment[]): string {
  let text = "";
  let head: Segment | undefined;
  segments.forEach((segment, i) => {
    head ??= segment;
    if (segment === head) {
      text += "/\n".repeat(segment.spacersBefore ?? 0);
    }
    const after = "/\n".repeat(head.spacersAfter ?? 0);
    if (segment.text.endsWith("\n\n")) {
      text += segment.text.slice(0, -1) + after + "\n";
    } else if (i === segments.length - 1 && after !== "") {
      text += segment.text + "\n" + after.slice(0, -1);
    } else {
      text += segment.text;
    }
    if (segment.text.endsWith("\n")) {
      head = undefined;
    }
  });
  return text;
}

/**
 * The lines of a separator run that sit between two of its line breaks, so hold only markup.
 */
function wholeLines(run: string): string[] {
  return run.split("\n").slice(1, -1);
}

const isSpacer = (line: string) => line.includes("/");

/**
 * Split the whole lines between two lyric lines at the page break, if there is one.
 * Spacers before the first blank line end the page above,
 * and spacers after the last one start the page below.
 * Spacers between two blank lines are on a page with no line, so they count for neither.
 */
function splitSpacers(lines: string[]): { closing: number; opening: number } {
  const blanks = lines.flatMap((line, i) => (isSpacer(line) ? [] : [i]));
  if (blanks.length === 0) {
    return { closing: 0, opening: lines.length };
  }
  return { closing: blanks[0], opening: lines.length - 1 - blanks[blanks.length - 1] };
}

/**
 * Set each line's spacer counts on its first segment, from the separator runs around it.
 */
function countSpacers(segments: Segment[], leading: string, separators: string[]): void {
  if (segments.length === 0) {
    return;
  }
  const set = (i: number, key: "spacersBefore" | "spacersAfter", count: number) => {
    if (count > 0) {
      segments[i][key] = count;
    }
  };
  // The start and the end of the lyrics count as page breaks.
  set(0, "spacersBefore", splitSpacers(wholeLines("\n\n" + leading)).opening);
  let head = 0;
  for (let i = 0; i < segments.length - 1; i++) {
    if (!separators[i].includes("\n")) {
      continue;
    }
    const { closing, opening } = splitSpacers(wholeLines(separators[i]));
    set(head, "spacersAfter", closing);
    set(i + 1, "spacersBefore", opening);
    head = i + 1;
  }
  const last = separators[separators.length - 1];
  set(head, "spacersAfter", splitSpacers(wholeLines(last + "\n\n")).closing);
}

function strongestSeparator(separators: string, includeMarkup: boolean): string {
  if (wholeLines(separators).some((line) => !isSpacer(line))) {
    return "\n\n";
  }
  if (separators.includes("\n")) {
    return "\n";
  }
  // A row break adds to the separator it sits in, which is a word break when it's alone.
  const rowBreak = separators.includes("|");
  if (separators.includes("_") || (rowBreak && !separators.includes("/"))) {
    return includeMarkup ? (rowBreak ? "|" : "_") : " ";
  }
  if (separators.includes("/")) {
    return includeMarkup ? (rowBreak ? "/|" : "/") : "";
  }
  return "";
}

/**
 * The drawn form of a segment's stored text.
 * A trailing `_` is the space between two words.
 * A trailing `/` is an invisible split inside one.
 * A row break draws as the separator it carries, `|` as a space and `/|` as nothing.
 * Newlines stay: the renderer groups lines on them.
 */
export function displayText(text: string): string {
  if (text.endsWith("/|")) {
    return text.slice(0, -2);
  }
  if (text.endsWith("_") || text.endsWith("|")) {
    return text.slice(0, -1) + " ";
  }
  if (text.endsWith("/")) {
    return text.slice(0, -1);
  }
  return text;
}

/**
 * Whether a segment's stored text ends with a row break.
 */
export function endsRow(text: string): boolean {
  return text.endsWith("|");
}

function width(segment: TimedSegment): number {
  return Math.max(displayText(segment.text).trim().length, 1);
}

/**
 * Give every hole a start, so a freshly split word doesn't vanish while its syllables are untimed.
 *
 * Only a hole timed on BOTH sides is filled. An untimed head or tail is work not done yet,
 * and filling it would spread an untimed second half of a song across the rest of the track.
 * An end that comes before its segment's start is dropped, so the segment runs to the next start.
 *
 * This runs on the render path only.
 * Nothing is written back, so a hole stays a hole in Adjust and Edit.
 */
export function resolveStarts(segments: TimedSegment[]): TimedSegment[] {
  const resolved = segments.map((segment) => ({ ...segment }));

  let i = 0;
  while (i < resolved.length) {
    if (resolved[i].start !== undefined) {
      i++;
      continue;
    }

    let end = i;
    while (end < resolved.length && resolved[end].start === undefined) {
      end++;
    }

    const before = i > 0 ? resolved[i - 1] : undefined;
    const after = end < resolved.length ? resolved[end] : undefined;
    if (before?.start !== undefined && after?.start !== undefined) {
      // A hole with its own end must start before it,
      // so the holes up to it are spread on their own.
      // A split of a word that had an end leaves one on its last syllable.
      let anchor = i - 1;
      let first = i;
      while (first < end) {
        const floor = resolved[anchor].end ?? (resolved[anchor].start as number);
        let last = first;
        let ownEnd = resolved[last].end;
        for (;;) {
          if (ownEnd !== undefined && ownEnd <= floor) {
            // The hole can't start before this end, so it would be drawn backwards.
            delete resolved[last].end;
            ownEnd = undefined;
          }
          if (ownEnd !== undefined || last === end - 1) break;
          ownEnd = resolved[++last].end;
        }
        const upper = ownEnd === undefined ? after.start : Math.min(ownEnd, after.start);
        spreadHoles(resolved, anchor, first, last + 1, upper);
        anchor = last;
        first = last + 1;
      }
    }

    i = end;
  }

  for (const segment of resolved) {
    if (segment.start !== undefined && segment.end !== undefined && segment.end < segment.start) {
      delete segment.end;
    }
  }

  return resolved;
}

/**
 * Spread the starts of the holes from `first` to `end` (excluded) between the timed segment at
 * `anchor` and `upper`, by the text each one draws.
 */
function spreadHoles(
  resolved: TimedSegment[],
  anchor: number,
  first: number,
  end: number,
  upper: number,
) {
  const before = resolved[anchor];
  // A hole starts after the preceding segment has ended. Anchoring on that segment's start
  // instead would put the hole inside it, which the region layer rejects as an overlap.
  // The anchor is capped at the upper bound,
  // or an end already dragged past it would move holes backwards.
  const release = before.end === undefined ? undefined : Math.min(before.end, upper);
  const lower = release ?? (before.start as number);
  // With an explicit end the span belongs to the holes alone. Without one the preceding
  // segment runs into them, so it takes a share too.
  const share = [
    release === undefined ? width(before) : 0,
    ...resolved.slice(first, end).map(width),
  ];
  const total = share.reduce((sum, w) => sum + w, 0);
  const span = upper - lower;

  let consumed = 0;
  for (let k = first; k < end; k++) {
    consumed += share[k - first];
    resolved[k].start = lower + (span * consumed) / total;
  }
}

export class LyricSegmentIterator {
  segments: Segment[];
  includeMarkup: boolean;
  constructor(lyrics: string, includeMarkup: boolean = false) {
    this.includeMarkup = includeMarkup;
    this.segments = parseLyrics(lyrics, includeMarkup);
  }

  *[Symbol.iterator](): IterableIterator<Segment> {
    for (let s of this.segments) {
      yield s;
    }
  }
}

// What an event that continues a line starts with.
// It draws nothing, and tells an import how to join the event to the one before.
export const ROW_MARKERS: Record<RowStart, string> = {
  break: "{break}",
  wrap: "{wrap}",
  wrapInSyllable: "{wrap in syllable}",
};

export class LyricSegment {
  text: string;
  timestamp: number;
  endTimestamp?: number;
  countIn: boolean;
  // Set on a segment that starts a row other than its line's first.
  rowStart?: RowStart;

  constructor(text: string, timestamp: number, endTimestamp?: number, countIn = false) {
    this.text = text;
    this.timestamp = timestamp;
    this.endTimestamp = endTimestamp;
    this.countIn = countIn;
  }

  toString(): string {
    return this.text;
  }

  withText(text: string): LyricSegment {
    const segment = new LyricSegment(text, this.timestamp, this.endTimestamp, this.countIn);
    segment.rowStart = this.rowStart;
    return segment;
  }

  adjustTimestamps(adjustment: number): LyricSegment {
    const newTs = this.timestamp + adjustment;
    const newEndTs = this.endTimestamp === undefined ? undefined : this.endTimestamp + adjustment;
    const segment = new LyricSegment(this.text, newTs, newEndTs, this.countIn);
    segment.rowStart = this.rowStart;
    return segment;
  }

  toAss() {
    // Render this segment as part of an ASS event line
    const durationInCentiseconds =
      toCentiseconds(this.endTimestamp ?? 0) - toCentiseconds(this.timestamp);
    return `{\\kf${durationInCentiseconds}}${this.text}`;
  }
}

// What a lyrics line needs to highlight its syllables in any mode.
export interface Highlight {
  mode: HighlightMode;
  // The style's colors after and before a syllable is sung, as values of a color tag.
  sung: string;
  unsung: string;
  // The width of each fragment of text, drawn one after another in the line's style.
  widths: (fragments: string[]) => number[];
}

// A syllable's colors, as values of a color tag.
export interface SyllableColors {
  sung: string;
  unsung: string;
  outline: string;
  shadow: string;
}

function colorTags({ sung, unsung, outline, shadow }: SyllableColors): string {
  return `\\1c${sung}\\2c${unsung}\\3c${outline}\\4c${shadow}`;
}

// A karaoke tag and the text it times. A pause between two segments has no text.
interface KaraokeChunk {
  text: string;
  // In centiseconds.
  duration: number;
  countIn: boolean;
  colors?: SyllableColors;
  // Set on a pause that a word's sweep crosses without stopping.
  dropped?: boolean;
}

/**
 * The line's words, as the indices of their chunks. A word runs from a syllable to the next
 * one that ends with whitespace, and takes in the pauses between its syllables.
 */
function karaokeWords(chunks: KaraokeChunk[]): number[][] {
  const words: number[][] = [];
  let word: number[] = [];
  const close = () => {
    while (word.length > 0 && chunks[word[word.length - 1]].text === "") word.pop();
    if (word.length > 0) words.push(word);
    word = [];
  };
  chunks.forEach((chunk, i) => {
    if (chunk.countIn) {
      close();
    } else if (chunk.text === "") {
      if (word.length > 0) word.push(i);
    } else {
      if (/^\s/.test(chunk.text)) close();
      word.push(i);
      if (/\s$/.test(chunk.text)) close();
    }
  });
  close();
  return words;
}

/**
 * Spread each word's time over its syllables by their widths, so that a sweep crosses the word
 * at one speed. The pauses inside a word are dropped, and the word still starts and ends on time.
 */
function spreadOverWords(chunks: KaraokeChunk[], widths: Highlight["widths"]): void {
  for (const word of karaokeWords(chunks)) {
    const sung = word.filter((i) => chunks[i].text !== "");
    const sizes = widths(sung.map((i) => chunks[i].text));
    const total = word.reduce((sum, i) => sum + chunks[i].duration, 0);
    const width = sizes.reduce((sum, size) => sum + size, 0);
    if (sung.length < 2 || width <= 0) continue;
    let covered = 0;
    let given = 0;
    sung.forEach((i, j) => {
      covered += sizes[j];
      const until = Math.round((total * covered) / width);
      chunks[i].duration = until - given;
      given = until;
    });
    word.filter((i) => chunks[i].text === "").forEach((i) => (chunks[i].dropped = true));
  }
}

// A syllable and the times for its karaoke tag.
export interface KaraokeSyllable {
  // The ASS text, including override tags and drawings.
  text: string;
  start: Timestamp;
  end: Timestamp;
  countIn: boolean;
  // Set when the syllable isn't drawn in its style's colors.
  colors?: SyllableColors;
}

/**
 * Write a row's text with a karaoke tag before each syllable.
 * The tags follow the highlight's mode. Without a highlight, every syllable is swept.
 * Each syllable keeps its own tag and duration, from which an import reads the timings.
 * As an exception, a sweep by word spreads the word's time over its syllables.
 * "word-instant" and "none" set the colors with override tags, because the export's libass
 * doesn't support `\kt`.
 */
export function karaokeText(
  syllables: KaraokeSyllable[],
  displayStartTime: Timestamp,
  leadInText = "",
  highlight?: Highlight,
): string {
  const mode = highlight?.mode ?? "sweep";
  // The line starts with a tag that holds the karaoke back until the first syllable.
  let singStartDelay = toCentiseconds(syllables[0].start) - toCentiseconds(displayStartTime);
  if (singStartDelay < 0) {
    const text = syllables.map((s) => s.text).join("");
    console.error(`Negative line startTime: ${text}: ${singStartDelay}`);
    singStartDelay = 0;
  }
  const chunks: KaraokeChunk[] = [];
  let previousEnd: number | undefined = undefined;
  for (const s of syllables) {
    if (previousEnd !== undefined && previousEnd < s.start) {
      const duration = toCentiseconds(s.start) - toCentiseconds(previousEnd);
      chunks.push({ text: "", duration, countIn: false });
    }
    const duration = toCentiseconds(s.end) - toCentiseconds(s.start);
    chunks.push({ text: s.text, duration, countIn: s.countIn, colors: s.colors });
    previousEnd = s.end;
  }
  if (highlight && mode === "word-sweep") {
    spreadOverWords(chunks, highlight.widths);
  }
  const wordStarts = new Set(karaokeWords(chunks).map((word) => word[0]));
  const tag = mode === "sweep" || mode === "word-sweep" ? "kf" : "k";

  // libass doesn't sweep a syllable that starts with whitespace, so that goes in the lead-in.
  let line = `{\\k${singStartDelay}}` + leadInText;
  let clock = singStartDelay;
  // Writes the tags that keep the colors or switch them. Later syllables reuse the last one set.
  let colorSwitch: ((colors: Pick<SyllableColors, "sung" | "unsung">) => string) | null = null;
  chunks.forEach((chunk, i) => {
    if (chunk.dropped) return;
    let tags = `\\${tag}${chunk.duration}`;
    if (highlight && !chunk.countIn && chunk.text !== "") {
      const previous = colorSwitch;
      // With both colors the same, the karaoke tags time the syllables but change nothing.
      if (mode === "none") {
        colorSwitch ??= ({ unsung }) => `\\1c${unsung}`;
      } else if (mode === "word-instant" && wordStarts.has(i)) {
        const at = clock * 10;
        colorSwitch = ({ sung, unsung }) =>
          `\\1c${unsung}\\2c${unsung}\\t(${at},${at + 1},\\1c${sung}\\2c${sung})`;
      }
      if (colorSwitch && colorSwitch !== previous && !chunk.colors) {
        tags += colorSwitch(highlight);
      }
    }
    if (chunk.colors) {
      tags += colorTags(chunk.colors) + (colorSwitch?.(chunk.colors) ?? "");
    }
    line += `{${tags}}${chunk.text}`;
    clock += chunk.duration;
  });
  return line;
}

const SEPARATOR_WIDTH_FRACTION = 0.75;
// How much further apart the title separator moves the title and the artist,
// on top of its thickness, as a multiple of the title's font size.
const SEPARATOR_ROOM = 0.05;
// How far the top of the capitals and the baseline are from the top of a row,
// as multiples of the font size. Both were measured in three of the bundled fonts.
const CAPITALS_TOP = 0.18;
const BASELINE = 0.81;

/**
 * Create the horizontal line between the title and the artist, shown for as long as the title.
 */
function createTitleSeparator(title: LyricsLine, thickness: number): LyricsLine {
  const width = Math.round(SUBTITLE_CANVAS.width * SEPARATOR_WIDTH_FRACTION);
  const shape = `{\\p1}m 0 0 l ${width} 0 ${width} ${thickness} 0 ${thickness}{\\p0}`;
  const separator = new LyricsLine([new LyricSegment(shape, title.timestamp, title.endTimestamp)]);
  separator.customDisplayStartTime = title.customDisplayStartTime;
  separator.customDisplayEndTime = title.customDisplayEndTime;
  separator.fadeInDuration = title.fadeInDuration;
  separator.fadeOutDuration = title.fadeOutDuration;
  return separator;
}

export type LineSpacing = Pick<KaraokeOptions, "lineSpacing" | "topMargin">;

const DEFAULT_SPACING: LineSpacing = {
  lineSpacing: DEFAULT_LINE_SPACING,
  topMargin: DEFAULT_TOP_MARGIN,
};

export class LyricsScreen {
  lines: LyricsLine[];
  kind: ScreenKind = "lyrics";
  startTimestamp?: Timestamp;
  // Seconds to delay the start of the audio. Only valid on the title screen and first lyrics screen.
  audioDelay: number = 0.0;
  // A lyrics screen's slots, spacers included. Without it, each line takes one slot.
  slotCount?: number;
  // For staggered timings, this screen's first lines are displayed early, in the slots the previous
  // screen's first lines leave, so the block may be laid out as if it had that screen's slot count
  // instead of its own (see placeStaggeredScreens).
  positionAsSlotCount?: number;
  // The lines from this slot down ignore positionAsSlotCount and sit where this screen's own slot
  // count puts them, which leaves the next screen room to return to its own layout.
  settledFromSlot?: number;
  // Staggered lines show this screen's lines in its first `earlySlots` slots
  // while the previous screen is still displayed.
  earlySlots = 0;
  // Multi-voice only: when this screen overlaps another voice in time, it is confined to a
  // vertical "lane" so the voices don't interleave (see createMultiVoiceAssFile). When unset,
  // the screen uses the full height (normal centered/aligned layout).
  verticalZone?: { top: number; height: number } | null = null;

  constructor(lines: LyricsLine[] = [], audioDelay = 0.0) {
    this.lines = lines;
    this.audioDelay = audioDelay;
  }

  get endTimestamp(): Timestamp {
    if (this.lines.length == 0) {
      return this.startTimestamp ?? 0;
    }
    return this.lines[this.lines.length - 1].endTimestamp;
  }

  get singStart(): Timestamp {
    return this.lines[0].singTimestamp;
  }

  get singEnd(): Timestamp {
    return this.lines[this.lines.length - 1].endTimestamp;
  }

  get segments(): LyricSegment[] {
    return this.lines.flatMap((l) => l.segments);
  }

  get staggered(): boolean {
    return this.earlySlots > 0;
  }

  get slots(): number {
    return this.slotCount ?? this.lines.length;
  }

  /**
   * The middle of the part of the canvas that the screen is centered in.
   */
  private get middle(): number {
    const { top, height } = this.verticalZone ?? { top: 0, height: SUBTITLE_CANVAS.height };
    return top + height / 2;
  }

  slotOf(lineInScreen: number): number {
    return this.lines[lineInScreen].slot ?? lineInScreen;
  }

  /**
   * Whether the line is one of this staggered screen's early lines,
   * which lie in the slots the previous screen's first lines leave.
   */
  showsEarly(lineInScreen: number): boolean {
    return this.endSlotOf(lineInScreen) <= this.earlySlots;
  }

  /**
   * Whether the line leaves early to make room for the next screen's early lines.
   */
  leavesEarlyFor(lineInScreen: number, next: LyricsScreen): boolean {
    return this.slotOf(lineInScreen) < next.earlySlots;
  }

  /**
   * The slot after the line's last row.
   */
  endSlotOf(lineInScreen: number): number {
    return this.slotOf(lineInScreen) + this.lines[lineInScreen].rowCount;
  }

  /**
   * Where the line is drawn, from the top of its first row to the bottom of the glyphs of its last.
   */
  getLineBounds(
    lineInScreen: number,
    fontSize: number,
    alignment: VerticalAlignment = VerticalAlignment.Middle,
    spacing: LineSpacing = DEFAULT_SPACING,
  ): { top: number; bottom: number } {
    const y = (slot: number) => this.getLineY(slot, fontSize, alignment, spacing);
    return {
      top: y(this.slotOf(lineInScreen)),
      bottom: y(this.endSlotOf(lineInScreen) - 1) + fontSize * GLYPH_BLOCK_RATIO,
    };
  }

  /**
   * The Y coordinate of the top of the line in the given slot.
   */
  getLineY(
    slot: number,
    fontSize: number,
    alignment: VerticalAlignment = VerticalAlignment.Middle,
    spacing: LineSpacing = DEFAULT_SPACING,
  ): number {
    const lineHeight = fontSize * spacing.lineSpacing;
    // The block is normally as tall as this screen's own slots, but a staggered screen is
    // positioned as if it had the previous screen's slot count (see positionAsSlotCount).
    const settled = slot >= (this.settledFromSlot ?? Infinity);
    const slotCount = settled ? this.slots : (this.positionAsSlotCount ?? this.slots);
    // libass draws each line from the top of its slot,
    // so the slack between the glyphs and the slot all ends up below the last line.
    // Centre on the glyphs rather than the slots, or the block sits half that slack too high.
    // Lanes use the same block as the screen,
    // so a voice doesn't jump when its screens start or stop overlapping another voice.
    const blockHeight = (slotCount - 1) * lineHeight + fontSize * GLYPH_BLOCK_RATIO;
    let firstLineTopMargin: number;
    // When confined to a lane (overlapping another voice), center the lines within the
    // lane regardless of the global alignment, so each voice stays a contiguous block.
    if (this.verticalZone) {
      // A block taller than its lane spills out of the lane, but stays inside the canvas.
      firstLineTopMargin = Math.max(
        0,
        Math.min(this.middle - blockHeight / 2, SUBTITLE_CANVAS.height - blockHeight),
      );
    } else {
      switch (alignment) {
        case VerticalAlignment.Top:
          firstLineTopMargin = fontSize * spacing.topMargin;
          break;
        case VerticalAlignment.Middle:
          firstLineTopMargin = this.middle - blockHeight / 2;
          break;
        case VerticalAlignment.Bottom:
          firstLineTopMargin = SUBTITLE_CANVAS.height - (slotCount + 1) * lineHeight;
          break;
      }
    }
    return Math.round(firstLineTopMargin + slot * lineHeight);
  }

  /**
   * Get the thickness of the line between the title and the artist, rounded to 0.01.
   * It is zero when the title or the artist is missing.
   */
  getSeparatorThickness({ titleSeparatorThickness = 0 }: KaraokeOptions): number {
    const named = this.lines.filter(({ segments }) => segments.some(({ text }) => text.trim()));
    return this.kind === "title" && named.length === 2
      ? Math.round(titleSeparatorThickness * 100) / 100
      : 0;
  }

  /**
   * Get the Y coordinates of the rows of each line of the title screen, which is always centered.
   * `fontSizes` holds the font size of each line.
   */
  getTitleRowTops(fontSizes: number[], options: KaraokeOptions): number[][] {
    const thickness = this.getSeparatorThickness(options);
    const room = thickness > 0 ? thickness + fontSizes[0] * SEPARATOR_ROOM : 0;
    let nextLine = 0;
    const offsets = this.lines.map(({ rowCount }, i) => {
      const lineTop = nextLine;
      const rowHeight = fontSizes[i] * options.lineSpacing;
      nextLine += rowCount * rowHeight + (i === 0 ? room : 0);
      return range(rowCount).map((row) => lineTop + row * rowHeight);
    });
    const lastRow = offsets.flat().at(-1) ?? 0;
    const blockHeight = lastRow + (fontSizes.at(-1) ?? 0) * GLYPH_BLOCK_RATIO;
    const top = this.middle - blockHeight / 2;
    return offsets.map((rows) => rows.map((offset) => Math.round(top + offset)));
  }

  /**
   * Get the Y coordinate of the top of the title separator,
   * which is centered between the title's baseline and the artist's capitals.
   */
  getTitleSeparatorTop(
    rowTops: number[][],
    [titleSize, artistSize]: number[],
    thickness: number,
  ): number {
    const baseline = rowTops[0][rowTops[0].length - 1] + titleSize * BASELINE;
    const capitals = rowTops[1][0] + artistSize * CAPITALS_TOP;
    return Math.round((baseline + capitals - thickness) / 2);
  }

  adjustTimestamps(adjustment: number): LyricsScreen {
    const lines = map(this.lines, method("adjustTimestamps", adjustment));
    const screen = new LyricsScreen(lines, this.audioDelay);
    screen.kind = this.kind;
    screen.slotCount = this.slotCount;
    screen.startTimestamp = this.startTimestamp;
    if (isNumber(this.startTimestamp)) {
      screen.startTimestamp = this.startTimestamp + adjustment;
    }
    // else {
    //   screen.startTimestamp = adjustment;
    // }
    return screen;
  }

  trimDisplayStart(adjustment: number): LyricsScreen {
    // Adjust the start of this screen's display by [adjustment]
    const newStartTime = this.startTimestamp ? this.startTimestamp + adjustment : adjustment;
    const firstAnimation = this.lines[0].timestamp;
    // The adjustment is often the gap up to the first line, which the sum can overshoot by a
    // rounding error.
    if (newStartTime > firstAnimation + 1e-9) {
      throw Error(
        `Cannot adjust screen display start by ${adjustment}s: display start is ${this.startTimestamp}, first line animates at ${firstAnimation}`,
      );
    }
    const trimmedScreen = new LyricsScreen(this.lines, this.audioDelay);
    trimmedScreen.kind = this.kind;
    trimmedScreen.slotCount = this.slotCount;
    trimmedScreen.startTimestamp = Math.min(newStartTime, firstAnimation);
    return trimmedScreen;
  }
}

/**
 * The shadow offset as override tags.
 * A style's Shadow field only takes one distance, which casts down and to the right.
 */
function shadowTags(options: KaraokeOptions): string {
  const { shadowX, shadowY } = options;
  return shadowDrawn(options) ? `{\\xshad${shadowX}\\yshad${shadowY}}` : "";
}

export class LyricsLine {
  segments: LyricSegment[];

  // Times to start/end display of the line, as opposed to animation. If none, screen start/end times
  // will be used.
  customDisplayStartTime?: Timestamp;
  customDisplayEndTime?: Timestamp;
  fadeInDuration: Seconds = 0.0;
  fadeOutDuration: Seconds = 0.0;
  // The display period the user stored, in the same time base as the segments.
  // It replaces the automatic one once every other pass has run (see applyStoredDisplayPeriods).
  storedDisplayStart?: Timestamp;
  storedDisplayEnd?: Timestamp;
  // The index of the segment that starts this line and holds its stored period.
  headIndex?: number;
  // The line's position on its page, counting spacers. Without it, the line sits at its index.
  slot?: number;
  // An automatic bound moved to make way for another line at the same height, or for a fade.
  startMoved = false;
  endMoved = false;

  constructor(segments: LyricSegment[] = []) {
    this.segments = segments;
  }

  toString(): string {
    return `LyricsLine(${this.segments.map((s) => s.toString()).join(" ")})`;
  }

  get timestamp(): Timestamp {
    if (this.segments.length == 0) {
      return 0.0;
    }
    return this.segments[0].timestamp;
  }

  set timestamp(ts: Timestamp) {
    this.segments[0].timestamp = ts;
  }

  /**
   * When the singing starts, which is after the line's count-in.
   */
  get singTimestamp(): Timestamp {
    return this.segments.find((segment) => !segment.countIn)?.timestamp ?? this.timestamp;
  }

  get endTimestamp(): Timestamp {
    if (this.segments.length == 0) {
      return this.timestamp;
    }
    return this.segments[this.segments.length - 1].endTimestamp ?? 0;
  }

  /**
   * The line's segments, row by row.
   */
  get rows(): LyricSegment[][] {
    const rows: LyricSegment[][] = [];
    for (const segment of this.segments) {
      if (rows.length === 0 || segment.rowStart) {
        rows.push([]);
      }
      rows[rows.length - 1].push(segment);
    }
    return rows;
  }

  get rowCount(): number {
    return 1 + this.segments.filter((segment) => segment.rowStart).length;
  }

  addSegmentToFront(newSegment: LyricSegment) {
    this.segments.unshift(newSegment);
  }

  addSegmentsToFront(newSegments: LyricSegment[]) {
    this.segments.unshift(...newSegments);
  }

  adjustTimestamps(adjustment: number): LyricsLine {
    const line = new LyricsLine(map(this.segments, method("adjustTimestamps", adjustment)));
    const shift = (time: Timestamp | undefined) =>
      time === undefined ? undefined : time + adjustment;
    line.customDisplayStartTime = shift(this.customDisplayStartTime);
    line.customDisplayEndTime = shift(this.customDisplayEndTime);
    line.storedDisplayStart = shift(this.storedDisplayStart);
    line.storedDisplayEnd = shift(this.storedDisplayEnd);
    line.fadeInDuration = this.fadeInDuration;
    line.fadeOutDuration = this.fadeOutDuration;
    line.headIndex = this.headIndex;
    line.slot = this.slot;
    return line;
  }
}

export type LyricEvent = [number, number];
export type Timestamp = number;

/**
 * Group timed segments into the lines and screens the renderer draws.
 * Each segment carries its own text, so there are no two sequences to keep in step.
 */
export function compileLyricTimings(segments: TimedSegment[]): LyricsScreen[] {
  const screens: LyricsScreen[] = [];
  let screen = new LyricsScreen();
  let line = new LyricsLine();
  // A line's display period and spacer counts live on its first segment, which may be untimed.
  let head: TimedSegment | undefined;
  let headIndex = 0;
  // The next free slot on the current page.
  let slot = 0;
  // A line that draws nothing takes no slot, but its spacers still do.
  const closeLine = (endsPage: boolean) => {
    slot += head?.spacersBefore ?? 0;
    if (line.segments.length > 0) {
      line.storedDisplayStart = head?.displayStart;
      line.storedDisplayEnd = head?.displayEnd;
      line.headIndex = headIndex;
      line.slot = slot++;
      screen.lines.push(line);
      line = new LyricsLine();
    }
    if (endsPage) {
      slot += head?.spacersAfter ?? 0;
    }
    head = undefined;
  };
  const closeScreen = () => {
    if (screen.lines.length > 0) {
      screen.slotCount = slot;
      screens.push(screen);
      screen = new LyricsScreen();
    }
    // A page that draws nothing adds no slots to the screen that continues past it.
    slot = 0;
  };

  // A row break before an untimed segment starts the row at the next segment that draws.
  let rowBreak = false;
  for (const [index, segment] of segments.entries()) {
    const { text, start, end } = segment;
    if (!head) {
      head = segment;
      headIndex = index;
      rowBreak = false;
    }
    // An untimed segment draws nothing, but its separator still breaks the line or screen,
    // so the break below runs either way.
    // Empty text means a timing with no lyric (see fromEvents).
    if (start !== undefined && text !== "") {
      const drawn = new LyricSegment(displayText(text), start, end);
      if (rowBreak && line.segments.length > 0) {
        drawn.rowStart = "break";
      }
      line.segments.push(drawn);
      rowBreak = false;
    }
    rowBreak ||= endsRow(text);
    if (text.endsWith("\n")) {
      closeLine(text.endsWith("\n\n"));
    }
    if (text.endsWith("\n\n")) {
      closeScreen();
    }
  }

  closeLine(true);
  closeScreen();
  return screens;
}

export function setSegmentEndTimes(screens: LyricsScreen[], songDuration: number): LyricsScreen[] {
  // Infer end times of segments if they are not already set, and clamp explicit end times so a segment
  // can't extend past the next one. Within a single voice you can't sing two segments at once,
  // so an end later than the next segment's start (e.g. a release dragged too far in the Adjust tab)
  // would otherwise double-colour two lines at the same time.
  const segments: LyricSegment[] = screens.flatMap((s) => s.lines.flatMap((l) => l.segments));
  segments.forEach((segment, i) => {
    const nextStart = i < segments.length - 1 ? segments[i + 1].timestamp : songDuration;
    if (!segment.endTimestamp) {
      segment.endTimestamp = nextStart;
    } else if (segment.endTimestamp > nextStart) {
      segment.endTimestamp = nextStart;
    }
  });
  return screens;
}

export function setScreenStartTimes(screens: LyricsScreen[]): LyricsScreen[] {
  // Set start times for screens to the end times of the previous screen
  let prevScreen = null;
  for (const screen of screens) {
    if (!prevScreen) {
      screen.startTimestamp = 0.0;
    } else {
      screen.startTimestamp = prevScreen.endTimestamp;
    }
    prevScreen = screen;
  }
  return screens;
}

export function adjustScreenTimestamps(
  screens: LyricsScreen[],
  adjustment: number,
): LyricsScreen[] {
  // Adjust all timings in [screens] forward by [adjustment] seconds.
  return map(screens, method("adjustTimestamps", adjustment));
}

export function denormalizeTimestamps(
  screens: LyricsScreen[],
  songDuration: number,
): LyricsScreen[] {
  // Explicitly set various timestamps
  return setScreenStartTimes(setSegmentEndTimes(screens, songDuration));
}

// Build the display parameters (one ASS style row's fields) for a style named `styleName`.
function buildDisplayParams(formatParams: Object, styleName: string): Record<string, unknown> {
  const displayParams: Record<string, unknown> = {
    Name: styleName,
    Fontname: "Arial Narrow",
    Fontsize: 20,
    PrimaryColour: [255, 0, 255, 255],
    SecondaryColour: [0, 255, 255, 255],
    OutlineColour: [0, 0, 0, 255],
    BackColour: [0, 0, 0, 0],
    Bold: -1,
    Italic: 0,
    Underline: 0,
    StrikeOut: 0,
    ScaleX: 100,
    ScaleY: 100,
    Spacing: 0,
    Angle: 0,
    BorderStyle: 1,
    Outline: 0,
    Shadow: 0,
    Alignment: 8,
    MarginL: 0,
    MarginR: 0,
    MarginV: 0,
    Encoding: 0,
    ...formatParams,
  };

  for (const key of ["PrimaryColour", "SecondaryColour", "OutlineColour", "BackColour"]) {
    displayParams[key] = colorToString(displayParams[key] as Color);
  }
  return displayParams;
}

// The ASS styles of the title screen's lines.
const TITLE_STYLE_NAMES = ["Title", "Artist"];

/**
 * Get the options that each line of the title screen is drawn with: the title's, then the artist's.
 */
function titleScreenOptions(options: KaraokeOptions): KaraokeOptions[] {
  const title = applyVoiceStyle(options, options.titleStyle);
  return [title, applyVoiceStyle(title, options.artistStyle)];
}

/**
 * Check whether two sets of options draw text in the same style.
 */
function sameLook(a: KaraokeOptions, b: KaraokeOptions): boolean {
  const look = (options: KaraokeOptions) =>
    JSON.stringify([buildDisplayParams(optionsToFormatParams(options), ""), shadowTags(options)]);
  return look(a) === look(b);
}

// The [Script Info] field holding the settings the subtitles can't show, as one line of YAML.
export const PROJECT_SETTINGS_KEY = "Project Settings";

export interface VoiceTrackRender {
  // Blank when the subtitles have a single unnamed voice.
  voice: string;
  styleName: string;
  displayParams: Record<string, unknown>;
  screens: LyricsScreen[];
  options: KaraokeOptions;
}

// An ASS style, with the options it draws.
export interface SceneStyle {
  styleName: string;
  displayParams: Record<string, unknown>;
  options: KaraokeOptions;
}

// A scene and the styles to draw it with.
export interface StyledScene {
  scene: Scene;
  // The styles of the scene's voices, then the title screen's own.
  styles: SceneStyle[];
  // The index of each scene line's style.
  lineStyles: number[];
  // The ASS text of each scene syllable, including override tags and drawings.
  assTexts: string[];
  // The colors of each scene syllable. Unset when every syllable is drawn in its style's colors.
  colors?: SyllableColors[];
}

/**
 * Get a syllable's plain text from its ASS text, without override blocks or drawings.
 */
function plainText(ass: string): string {
  let drawing = false;
  let text = "";
  for (const [chunk, block] of ass.matchAll(/(\{[^}]*\})|[^{]+|\{/g)) {
    if (block) {
      const scale = /\\p(\d+)/.exec(block);
      drawing = scale ? Number(scale[1]) > 0 : drawing;
    } else if (!drawing) {
      text += chunk;
    }
  }
  return text;
}

function syllableKind(screen: LyricsScreen, segment: LyricSegment): SyllableKind {
  if (screen.kind === "title") {
    return "title";
  }
  if (screen.kind === "instrumental") {
    return "bar";
  }
  return segment.countIn ? "countIn" : "sung";
}

/**
 * Create the scene of the laid-out voices, with the styles to draw it with.
 * `backgroundOffset` only affects the time map, so it isn't needed to write the subtitles.
 */
export function createStyledScene(renders: VoiceTrackRender[], backgroundOffset = 0): StyledScene {
  const styles = renders.map(({ styleName, displayParams, options }): SceneStyle => ({
    styleName,
    displayParams,
    options,
  }));
  // The index of the style of each line of the title screen.
  // The title shares the lyrics' style when it looks the same, and the artist the title's.
  const titleStyles: number[] = [];
  if (renders[0]?.screens.some((screen) => screen.kind === "title")) {
    let inherited = 0;
    titleScreenOptions(renders[0].options).forEach((options, i) => {
      if (!sameLook(options, styles[inherited].options)) {
        const styleName = TITLE_STYLE_NAMES[i];
        const displayParams = buildDisplayParams(optionsToFormatParams(options), styleName);
        styles.push({ styleName, displayParams, options });
        inherited = styles.length - 1;
      }
      titleStyles.push(inherited);
    });
  }
  const lineStyles: number[] = [];
  const scene: Scene = {
    canvas: { width: SUBTITLE_CANVAS.width, height: SUBTITLE_CANVAS.height },
    timeMap: { songDelay: renders.length > 0 ? songOffset(renders[0]) : 0, backgroundOffset },
    voices: renders.map(({ voice }) => ({ name: voice })),
    screens: [],
    lines: [],
    syllables: [],
  };
  const assTexts: string[] = [];
  // A segment shown in two places is the same object in both.
  const segments = new Map<LyricSegment, number>();
  renders.forEach((render, voice) => {
    for (const screen of render.screens) {
      const { options } = render;
      const screenStyles = screen.lines.map((_, i) =>
        screen.kind === "title" ? titleStyles[i] : voice,
      );
      const fontSizes = screenStyles.map((style) => styles[style].displayParams.Fontsize as number);
      // The alignment lays out the lyrics. The title screen stays centred.
      const rowTops =
        screen.kind === "title"
          ? screen.getTitleRowTops(fontSizes, options)
          : screen.lines.map((_, i) =>
              range(screen.slotOf(i), screen.endSlotOf(i)).map((slot) =>
                screen.getLineY(slot, fontSizes[i], options.verticalAlignment, options),
              ),
            );
      const lines = [...screen.lines];
      const thickness = screen.getSeparatorThickness(options);
      if (thickness > 0) {
        const separatorTop = screen.getTitleSeparatorTop(rowTops, fontSizes, thickness);
        lines.splice(1, 0, createTitleSeparator(lines[0], thickness));
        rowTops.splice(1, 0, [separatorTop]);
        screenStyles.splice(1, 0, screenStyles[0]);
      }
      lineStyles.push(...screenStyles);
      const start = screen.startTimestamp ?? 0;
      const end = screen.endTimestamp;
      const zone = screen.verticalZone;
      scene.screens.push({
        kind: screen.kind,
        voice,
        start,
        end,
        lane: zone ? { top: zone.top, height: zone.height } : null,
      });
      lines.forEach((line, lineInScreen) => {
        const tops = rowTops[lineInScreen];
        const where = { voice, screen: scene.screens.length - 1, line: scene.lines.length };
        const rows = line.rows.map((row, rowInLine) => ({
          top: tops[rowInLine],
          ...(rowInLine > 0 ? { startedBy: row[0].rowStart } : {}),
          syllables: row.map((segment) => {
            if (!segments.has(segment)) {
              segments.set(segment, segments.size);
            }
            assTexts.push(segment.text);
            return (
              scene.syllables.push({
                segment: segments.get(segment)!,
                kind: syllableKind(screen, segment),
                text: plainText(segment.text),
                start: segment.timestamp,
                end: segment.endTimestamp ?? segment.timestamp,
                ...where,
                row: rowInLine,
              }) - 1
            );
          }),
        }));
        scene.lines.push({
          voice,
          screen: where.screen,
          shownFrom: line.customDisplayStartTime ?? start,
          shownUntil: line.customDisplayEndTime ?? end,
          fadeIn: line.fadeInDuration,
          fadeOut: line.fadeOutDuration,
          rows,
        });
      });
    }
  });
  return {
    scene,
    styles,
    lineStyles,
    assTexts,
  };
}

function fadeTag({ fadeIn, fadeOut }: SceneLine): string {
  if (fadeIn == 0 && fadeOut == 0) {
    return "";
  }
  return `{\\fad(${Math.floor(fadeIn * 1000)},${Math.floor(fadeOut * 1000)})}`;
}

/**
 * Write the line's Dialogue events, one per row.
 */
function lineEvents(
  { scene, assTexts, colors }: StyledScene,
  line: SceneLine,
  style: string,
  tags: string,
  actor: string,
  sweep: boolean,
  highlight?: Highlight,
  layer = LYRICS_LAYER,
): string[] {
  const screen = scene.screens[line.screen];
  const first = line.rows[0]?.syllables[0];
  const start = first === undefined ? 0 : scene.syllables[first].start;
  if (isNaN(start) || isNaN(screen.start) || isNaN(screen.end)) {
    console.error("NaN value for line", line, screen);
    throw Error("NaN value for timestamp");
  }
  const rows = line.rows.map(({ syllables }) =>
    syllables.map((i): KaraokeSyllable => ({
      text: assTexts[i],
      start: scene.syllables[i].start,
      end: scene.syllables[i].end,
      countIn: scene.syllables[i].kind === "countIn",
      ...(colors && { colors: colors[i] }),
    })),
  );
  // The whitespace between two rows starts the second, since a reader may trim the end of the
  // line that holds the first. libass draws whitespace at neither end of a row.
  const spaces = rows.map(() => "");
  for (let row = 1; row < rows.length; row++) {
    const last = rows[row - 1][rows[row - 1].length - 1];
    const [space] = last.text.match(/\s+$/) ?? [""];
    if (space) {
      last.text = last.text.slice(0, -space.length);
      spaces[row] = space;
    }
  }
  return rows.map((syllables, row) => {
    const text =
      (row > 0 ? ROW_MARKERS[line.rows[row].startedBy!] : "") +
      tags +
      fadeTag(line) +
      (sweep
        ? karaokeText(syllables, line.shownFrom, spaces[row], highlight)
        : spaces[row] +
          syllables.map((s) => (s.colors ? `{${colorTags(s.colors)}}` : "") + s.text).join(""));
    const event: Record<(typeof EVENT_FIELDS)[number], string | number> = {
      Layer: layer,
      Start: floatToTimecode(line.shownFrom),
      End: floatToTimecode(line.shownUntil),
      Style: style,
      Name: actor,
      MarginL: 0,
      MarginR: 0,
      MarginV: line.rows[row].top,
      Effect: "",
      Text: text,
    };
    return `Dialogue: ${EVENT_FIELDS.map((field) => event[field]).join(",")}`;
  });
}

export function lineStyle({ styles, lineStyles }: StyledScene, line: number): SceneStyle {
  return styles[lineStyles[line]];
}

/**
 * Get a voice's name for the actor field.
 * The field ends at a comma, and an import reads the voice back from it.
 */
function actorName(scene: Scene, voice: number): string {
  return scene.voices[voice].name.replace(/,/g, " ").trim() || "Singer";
}

/**
 * Write the events of every line without a sweep, each line on a layer of its own.
 * Lines shown at the same height would otherwise push each other away.
 */
export function stillAssEvents(
  styled: StyledScene,
  fonts: FontLibrary,
  firstLayer: number,
): string {
  const { scene } = styled;
  return scene.lines
    .map((line, i) => {
      const { styleName, displayParams, options } = lineStyle(styled, i);
      const fontName = displayParams.Fontname as string;
      const events = lineEvents(
        styled,
        line,
        styleName,
        shadowTags(options),
        actorName(scene, line.voice),
        false,
        undefined,
        firstLayer + i,
      );
      return withFallbackFonts(events.join("\n") + "\n", fontName, fonts.covered(fontName));
    })
    .join("");
}

export function lineAssEvents(
  styled: StyledScene,
  lineIndex: number,
  widths: Highlight["widths"] = (fragments) => fragments.map((fragment) => fragment.length),
): string {
  const { scene } = styled;
  const line = scene.lines[lineIndex];
  const { kind } = scene.screens[line.screen];
  const { styleName, displayParams, options } = lineStyle(styled, lineIndex);
  const actor = actorName(scene, line.voice);
  // A sweep tells singers to sing, so the title is drawn without one.
  const sweep = kind !== "title";
  const colorTag = (key: string) => `&H${String(displayParams[key]).slice(-6)}&`;
  // Only lyrics follow the mode. The instrumental bar shows how long the break has left,
  // so it always sweeps.
  const highlight: Highlight | undefined =
    kind === "lyrics"
      ? {
          mode: options.highlightMode ?? DEFAULT_HIGHLIGHT_MODE,
          sung: colorTag("PrimaryColour"),
          unsung: colorTag("SecondaryColour"),
          widths,
        }
      : undefined;
  const shadow = shadowTags(options);
  return lineEvents(styled, line, styleName, shadow, actor, sweep, highlight).join("\n") + "\n";
}

/**
 * Render one ASS document from a scene. Each voice contributes its own [V4+ Styles] row and its
 * screens' events, tagged with that voice's style. All voices share the same style field set
 * (Format line), since displayParams always has every key.
 */
export function renderAssDocument(
  styled: StyledScene,
  fonts: FontLibrary,
  projectSettings?: string,
): string {
  const { scene, styles } = styled;
  const formatKeys = Object.keys(styles[0].displayParams);
  const styleLines = styles
    .map((t) => `Style: ${formatKeys.map((k) => t.displayParams[k]).join(",")}`)
    .join("\n");
  // The canvas the line positions in getLineY were computed against.
  const videoWidth = SUBTITLE_CANVAS.width;
  const videoHeight = SUBTITLE_CANVAS.height;

  // Audio Delay and Project Settings aren't ASS fields, so libass ignores them.
  // An ASS import reads the delay to move the timings back to the song's time,
  // and the settings for what the subtitles can't show.
  let assText = `[Script Info]
; Script generated by ${appName()}
ScriptType: v4.00+
LayoutResX: ${videoWidth}
LayoutResY: ${videoHeight}
PlayResX: ${videoWidth}
PlayResY: ${videoHeight}
ScaledBorderAndShadow: yes
YCbCr Matrix: None
WrapStyle: 2
Audio Delay: ${scene.timeMap.songDelay.toFixed(3)}
${projectSettings ? `${PROJECT_SETTINGS_KEY}: ${projectSettings}\n` : ""}
[V4+ Styles]
Format: ${formatKeys.join(", ")}
${styleLines}

[Events]
Format: ${EVENT_FIELDS.join(", ")}
`;
  scene.lines.forEach((_, line) => {
    const { displayParams } = lineStyle(styled, line);
    const fontName = displayParams.Fontname as string;
    const widths = (fragments: string[]) =>
      fonts.widths(fragments, fontName, displayParams.Fontsize as number);
    const events = lineAssEvents(styled, line, widths);
    assText += withFallbackFonts(events, fontName, fonts.covered(fontName));
  });
  return assText;
}

function createSubtitles(
  screens: LyricsScreen[],
  options: KaraokeOptions,
  formatParams: Object,
  fonts: FontLibrary,
): string {
  const displayParams = buildDisplayParams(formatParams, "Default");
  return renderAssDocument(
    createStyledScene([{ voice: "", styleName: "Default", displayParams, screens, options }]),
    fonts,
  );
}

/**
 * Each voice's screens as the automatic rules lay them out, before any stored display period applies.
 * Only the first voice gets the title screen.
 * The voices share one audio track, so when the title screen or a quick-start count-in delays it,
 * every voice moves by the same amount.
 */
function createAutomaticScreens(
  tracks: VoiceTrack[],
  songDuration: number,
  title: string,
  artist: string,
  fonts: FontLibrary,
): LyricsScreen[][] {
  // A voice with no lyrics yet has no screens, and the decorators below index into screens[0].
  const firstStarts = (screensByVoice: LyricsScreen[][]) =>
    screensByVoice
      .filter((screens) => screens.length > 0)
      .map(([first]) => first.lines[0].timestamp);

  const compiled = tracks.map(({ segments }) =>
    denormalizeTimestamps(compileLyricTimings(resolveStarts(segments)), songDuration),
  );
  const minLead = minimumLead(compiled);
  const primary = tracks[0].options;
  const quickStart = quickStartDelay(firstStarts(compiled), primary);
  const counted = compiled.map((screens, i) => {
    const { options } = tracks[i];
    if (screens.length === 0 || options.countInMode === "none") {
      return screens;
    }
    return addGapCountIns(addQuickStartCountIn(screens, options, quickStart), options);
  });

  const introLength = Math.min(...firstStarts(counted));
  const duration = primary.titleScreenDuration ?? TITLE_SCREEN_DURATION;
  const titled = primary.addTitleScreen && duration > 0 && counted[0].length > 0;
  const screensByVoice = counted.map((screens, i) => {
    const { options } = tracks[i];
    if (screens.length === 0) {
      return screens;
    }
    if (titled && i > 0) {
      screens = delaySong(screens, titleScreenDelay(introLength, duration));
    } else if (titled && primary.showTitle === false) {
      screens = makeRoomForTitleScreen(screens, introLength, duration);
    } else if (titled) {
      screens = addTitleScreen(screens, title, artist, introLength, duration);
    }
    wrapScreens(screens, options, titleScreenOptions(options), fonts);
    if (options.addStaggeredLines) {
      screens = displayQuickLinesEarly(screens, options, minLead);
    }
    screens = addOverlappingCountIns(screens, options);
    if (tracks.length === 1 && options.instrumentalThreshold > 0) {
      screens = addIntroInstrumentalScreen(screens, options, titled ? duration : 0);
      screens = addInstrumentalScreens(screens, options);
    }
    return screens;
  });
  return tracks.length > 1
    ? addSharedInstrumentalScreens(screensByVoice, primary, titled ? duration : 0)
    : screensByVoice;
}

/**
 * One voice's screens with its stored display periods applied.
 * Unlike `layOutVoices`, this leaves automatic periods that overlap a stored one as they are.
 */
export function createScreens(
  segments: TimedSegment[],
  songDuration: number,
  title: string,
  artist: string,
  options: KaraokeOptions,
  fonts: FontLibrary = new FontLibrary(),
): LyricsScreen[] {
  let [screens] = createAutomaticScreens(
    [{ voice: "", segments, options }],
    songDuration,
    title,
    artist,
    fonts,
  );
  screens = showLinesByTheirStart(screens);
  if (options.useStoredDisplayPeriods) {
    screens = applyStoredDisplayPeriods(screens);
    endTitleScreenBy(screens, earliestStoredStart(screens));
    screens = fitInstrumentalScreens(screens);
  }
  return screens;
}

// Derive the ASS style format params (font + colors + bold/italic) from karaoke options.
function optionsToFormatParams(options: KaraokeOptions): Record<string, unknown> {
  const primaryColor = options.color.primary;
  const secondaryColor = options.color.secondary;
  // An outline or shadow that isn't drawn is written fully transparent.
  const effectColor = (drawn: boolean, color: BuefyColor | null): Color => {
    if (!drawn) return [0, 0, 0, 255];
    const { red, green, blue } = color ?? defaultEffectColor();
    return [red, green, blue, 0];
  };

  const formatParams: Record<string, unknown> = {
    Fontname: options.font.name,
    Fontsize: options.font.size,
    PrimaryColour: [primaryColor.red, primaryColor.green, primaryColor.blue, 0],
    SecondaryColour: [secondaryColor.red, secondaryColor.green, secondaryColor.blue, 0],
    OutlineColour: effectColor(outlineDrawn(options), options.color.outline),
    BackColour: effectColor(shadowDrawn(options), options.color.shadow),
    BorderStyle: 1,
    Outline: options.outlineWidth,
    // shadowTags sets the offset on each line.
    Shadow: 0,
  };
  // Only override Bold/Italic when explicitly set, so default output is unchanged.
  // ASS uses -1 for bold-on and 1 for italic-on.
  if (options.font.bold !== undefined) {
    formatParams["Bold"] = options.font.bold ? -1 : 0;
  }
  if (options.font.italic !== undefined) {
    formatParams["Italic"] = options.font.italic ? 1 : 0;
  }
  return formatParams;
}

export function createAssFile(
  segments: TimedSegment[],
  songDuration: number,
  title: string,
  artist: string,
  options: KaraokeOptions,
  fonts: FontLibrary = new FontLibrary(),
) {
  // Entry point to subtitles. Creates an .ass file from the given info.
  const [{ screens }] = layOutVoices(
    [{ voice: "", segments, options }],
    songDuration,
    title,
    artist,
    fonts,
  );
  return createSubtitles(screens, options, optionsToFormatParams(options), fonts);
}

export interface VoiceTrack {
  voice: string;
  segments: TimedSegment[];
  options: KaraokeOptions;
}

// Turn an arbitrary voice id into a valid, unique ASS style name.
function styleNameForVoice(index: number): string {
  return `V${index}`;
}

// Entry point for multi-voice subtitles. Each voice is rendered independently (its own lyrics, timings, and
// style) and composited into one ASS file. This mirrors the core design choice (see frontend/lib/voices.ts):
// a voice is a self-contained single-voice project, so we just run the normal `createScreens` per voice and
// concatenate the resulting dialogue events into one document — ASS handles overlapping events natively,
// which is exactly why independent voices compose cleanly here.
//
// The title and instrumental-break screens are genuinely global (one song, shown once), so only the FIRST
// track contributes them, or else every voice would draw its own and they'd stack. Count-ins, by contrast,
// stay PER VOICE — each voice gets its own "***" lead-in before its lines. An instrumental break only
// fills the time when no voice sings, so `deferScreenStarts` stops a voice's text displaying from the
// end of its previous line across a long gap while another voice sings.
function screensOverlapInTime(a: LyricsScreen, b: LyricsScreen): boolean {
  if (a.startTimestamp == null || b.startTimestamp == null) {
    return false;
  }
  return shownFrom(a) < b.endTimestamp && shownFrom(b) < a.endTimestamp;
}

/**
 * When the screen's first line appears, which a line shown early puts before the screen's start.
 */
function shownFrom(screen: LyricsScreen): Timestamp {
  return Math.min(
    screen.startTimestamp ?? 0,
    ...screen.lines.flatMap((line) => line.customDisplayStartTime ?? []),
  );
}

type Lane = { top: number; height: number };

// Screens of one voice that share a lane.
interface LaneUnit {
  voice: number;
  screens: LyricsScreen[];
  // The height of the unit's tallest block.
  need: number;
  lane: Lane | null;
}

/**
 * Get the height of a screen's block, from the top of its first slot to the bottom of the glyphs in
 * its last slot.
 */
function blockHeight(screen: LyricsScreen, { font, lineSpacing }: KaraokeOptions): number {
  return (screen.slots - 1) * font.size * lineSpacing + font.size * GLYPH_BLOCK_RATIO;
}

/**
 * Group each voice's screens into units that share a lane: a screen, then the staggered screens
 * after it for as long as the unit and the staggered screen both overlap another voice.
 * A staggered screen's early lines only fill the slots left by the previous screen's lines
 * when both screens are in the same lane.
 * Following a staggered screen that overlaps no other voice into a lane would put every screen
 * staggered after it in that lane too, possibly down to the end of the song.
 */
function laneUnits(renders: VoiceTrackRender[]): LaneUnit[] {
  const units: LaneUnit[] = [];
  renders.forEach(({ screens, options }, voice) => {
    const others = renders.flatMap((render, other) => (other === voice ? [] : render.screens));
    let unit: LaneUnit | undefined;
    let unitOverlaps = false;
    for (const screen of screens) {
      const overlaps = others.some((other) => screensOverlapInTime(screen, other));
      if (unit && screen.staggered && overlaps && unitOverlaps) {
        unit.screens.push(screen);
        unit.need = Math.max(unit.need, blockHeight(screen, options));
      } else {
        unit = { voice, screens: [screen], need: blockHeight(screen, options), lane: null };
        units.push(unit);
        unitOverlaps = overlaps;
      }
    }
  });
  return units;
}

/**
 * Check whether a screen of `a` and a screen of `b` are shown at the same time.
 */
function unitsOverlap(a: LaneUnit, b: LaneUnit): boolean {
  return a.screens.some((screen) => b.screens.some((other) => screensOverlapInTime(screen, other)));
}

/**
 * Get the lane of `unit`, between the lanes of the voices above and below it.
 * Each voice that overlaps the unit gets the height its tallest overlapping block needs, plus an
 * equal share of the height left over. When the voices need more than the canvas, every share
 * shrinks in proportion.
 * A lane in `placed` stays where it is, so the unit's lane only takes the height those lanes leave.
 */
function laneFor(unit: LaneUnit, overlapping: LaneUnit[], placed: Set<LaneUnit>): Lane {
  const { height } = SUBTITLE_CANVAS;
  const needs = new Map<number, number>([[unit.voice, unit.need]]);
  for (const { voice, need } of overlapping) {
    needs.set(voice, Math.max(needs.get(voice) ?? 0, need));
  }
  const voices = sortBy([...needs.keys()]);
  const total = sum([...needs.values()]);
  const share = (voice: number) =>
    total <= height
      ? needs.get(voice)! + (height - total) / voices.length
      : (needs.get(voice)! * height) / total;
  let top = sum(voices.filter((voice) => voice < unit.voice).map(share));
  let bottom = top + share(unit.voice);

  const fixed = overlapping.flatMap((other) =>
    other.lane && placed.has(other) ? [{ voice: other.voice, lane: other.lane }] : [],
  );
  const upper = Math.max(
    0,
    ...fixed.filter(({ voice }) => voice < unit.voice).map(({ lane }) => lane.top + lane.height),
  );
  const lower = Math.min(
    height,
    ...fixed.filter(({ voice }) => voice > unit.voice).map(({ lane }) => lane.top),
  );
  top = Math.max(top, upper);
  bottom = Math.min(bottom, lower);
  if (bottom - top < unit.need) {
    // The lane grows around its middle, as far as the placed lanes allow.
    const grown = Math.max(0, Math.min(unit.need, lower - upper));
    top = Math.min(Math.max((top + bottom) / 2 - grown / 2, upper), lower - grown);
    bottom = top + grown;
  }
  return { top: Math.round(top), height: Math.round(bottom) - Math.round(top) };
}

/**
 * Give a lane to each unit of screens that overlaps another voice, so that simultaneous voices
 * stack as separate blocks, the first voice on top, instead of libass's collision avoidance
 * interleaving them.
 * The lanes are placed in the order their units appear, and a lane never moves for a later one.
 * Any other screen keeps its full-height layout.
 * This runs on the automatic periods, so a stored period never moves a line to another height.
 */
function assignVoiceLanes(renders: VoiceTrackRender[]): void {
  const units = laneUnits(renders);
  const placed = new Set<LaneUnit>();
  const appears = (unit: LaneUnit) => shownFrom(unit.screens[0]);
  for (const unit of sortBy(units, [appears, ({ voice }) => voice])) {
    const overlapping = units.filter(
      (other) => other.voice !== unit.voice && unitsOverlap(unit, other),
    );
    if (overlapping.length > 0) {
      unit.lane = laneFor(unit, overlapping, placed);
    }
    placed.add(unit);
  }
  for (const { screens, lane } of units) {
    screens.forEach((screen) => (screen.verticalZone = lane && { ...lane }));
  }
  // A staggered screen's early lines need the lane of the screen before it.
  for (const render of renders) {
    for (const [i, screen] of render.screens.entries()) {
      const previous = render.screens[i - 1];
      if (i > 0 && screen.staggered && !isEqual(previous.verticalZone, screen.verticalZone)) {
        unstagger(previous, screen, render.options);
      }
    }
  }
}

/**
 * Every voice's screens as the video lays them out, lanes included, in the order of `tracks`.
 * Heights come from the automatic periods alone, and stored periods only change when lines are shown.
 */
export function layOutVoices(
  tracks: VoiceTrack[],
  songDuration: number,
  title: string,
  artist: string,
  fonts: FontLibrary = new FontLibrary(),
): VoiceTrackRender[] {
  // The title and instrumental-break screens are global: only the primary voice draws them.
  // Count-ins stay per voice.
  const voiceTracks: VoiceTrack[] = tracks.map((track, index) => ({
    ...track,
    options: index === 0 ? track.options : { ...track.options, addTitleScreen: false },
  }));
  const screensByVoice =
    tracks.length > 0
      ? createAutomaticScreens(voiceTracks, songDuration, title, artist, fonts)
      : [];
  const renders: VoiceTrackRender[] = voiceTracks.map(({ voice, options }, index) => {
    // The primary voice shows its next screen from the end of the last one through a gap shorter
    // than the threshold, and through every gap when breaks are off, as it does on its own.
    const threshold = options.instrumentalThreshold;
    const screens =
      index > 0
        ? deferScreenStarts(screensByVoice[index])
        : tracks.length > 1 && threshold > 0
          ? deferScreenStarts(screensByVoice[0], threshold)
          : screensByVoice[0];
    const styleName = styleNameForVoice(index);
    return {
      voice,
      styleName,
      displayParams: buildDisplayParams(optionsToFormatParams(options), styleName),
      screens,
      options,
    };
  });
  assignVoiceLanes(renders);
  for (const render of renders) {
    placeStaggeredScreens(render.screens, render.options);
    render.screens = showLinesByTheirStart(render.screens);
    if (render.options.useStoredDisplayPeriods) {
      render.screens = applyStoredDisplayPeriods(render.screens);
    }
  }
  // The title screen is global, so it gives way to every voice's stored periods.
  const storedStarts = renders
    .filter((render) => render.options.useStoredDisplayPeriods)
    .map((render) => earliestStoredStart(render.screens))
    .filter((start) => start !== undefined);
  if (renders.length > 0 && storedStarts.length > 0) {
    endTitleScreenBy(renders[0].screens, Math.min(...storedStarts));
  }
  giveWayToStoredPeriods(renders);
  endTrailingTimesAtLeads(renders);
  fadeLines(renders, songDuration);
  for (const render of renders) {
    render.screens = fitInstrumentalScreens(
      render.screens,
      renders.flatMap((other) => (other === render ? [] : other.screens)),
    );
    fadeInstrumentalScreens(render.screens);
  }
  return renders;
}

export function createMultiVoiceAssFile(
  tracks: VoiceTrack[],
  songDuration: number,
  title: string,
  artist: string,
  fonts: FontLibrary = new FontLibrary(),
  projectSettings?: string,
): string {
  if (tracks.length === 0) {
    return "";
  }
  return renderAssDocument(
    createStyledScene(layOutVoices(tracks, songDuration, title, artist, fonts)),
    fonts,
    projectSettings,
  );
}
