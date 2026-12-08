// The Lyrics tab's preview of the pages around the cursor's line.

import { maxBy, sortBy } from "lodash-es";
import { LyricsLine, LyricsScreen, VoiceTrackRender, resolveStarts } from "@/lib/timing";
import { TimedSegment, segmentWord, splitLines } from "@/lib/timedSegments";
import { DEFAULT_VOICE_ID, TAG_PATTERN, VoiceId, parseMembers } from "@/lib/voices";

// One line of the lyric text that holds lyrics, in the order of the text.
export interface DocumentLine {
  // The offset from which the cursor is on the line. It is the line's first character, or the
  // first character of the spacers and tag lines above it that belong to the line.
  from: number;
  // The voices that sing the line, as its tag or an earlier tag names them.
  voices: VoiceId[];
  // The line's index among the lines of each voice in `voices`.
  indexByVoice: Record<VoiceId, number>;
}

// A stand-in segment lasts this long per character it draws, about the pace of singing.
const SECONDS_PER_CHARACTER = 0.1;
const MIN_SEGMENT_SECONDS = 0.2;
const PAUSE_AFTER_LINE = 0.5;
const PAUSE_AFTER_PAGE = 2;
// Stand-in timings of lyrics without any timing start here.
const FIRST_START = 1;
const FRAME_MARGIN = 0.02;

/**
 * List the lines of `text` that hold lyrics, with the voices that sing each line.
 * Tags are read as `parseAnnotatedLyrics` reads them.
 * A spacer or a tag line belongs to the line below it when no blank line comes between the two,
 * as `parseLyrics` counts spacers.
 */
export function documentLines(text: string): DocumentLine[] {
  const lines: DocumentLine[] = [];
  const counts: Record<VoiceId, number> = {};
  let members: VoiceId[] = [DEFAULT_VOICE_ID];
  let from = 0;
  // The start of the spacers and tag lines since the last blank line, which belong to the next line.
  let pendingFrom: number | null = null;
  for (const rawLine of text.split("\n")) {
    const match = rawLine.match(TAG_PATTERN);
    if (match) {
      const tagged = parseMembers(match[1]);
      if (tagged.length > 0) {
        members = tagged;
      }
    }
    const content = match ? rawLine.slice(match[0].length) : rawLine;
    // A line of markup alone, such as a spacer, holds no segment.
    if (/[^\s/_|]/.test(content)) {
      const indexByVoice: Record<VoiceId, number> = {};
      for (const voice of members) {
        indexByVoice[voice] = counts[voice] ?? 0;
        counts[voice] = indexByVoice[voice] + 1;
      }
      lines.push({ from: pendingFrom ?? from, voices: members, indexByVoice });
      pendingFrom = null;
    } else if (!match && !content.includes("/")) {
      // A blank line breaks the page, and a line of markup without a slash does too.
      pendingFrom = null;
    } else {
      pendingFrom ??= from;
    }
    from += rawLine.length + 1;
  }
  return lines;
}

/**
 * Get the lyric line at `offset`. On a blank line, or on a spacer that belongs to no line below,
 * it is the line above. Above every line it is the first line.
 */
export function lineAt(lines: DocumentLine[], offset: number): DocumentLine | null {
  let found: DocumentLine | null = lines[0] ?? null;
  for (const line of lines) {
    if (line.from > offset) {
      break;
    }
    found = line;
  }
  return found;
}

/**
 * Get the index of the first segment of each line.
 */
export function lineHeads(segments: TimedSegment[]): number[] {
  const heads: number[] = [];
  let index = 0;
  for (const line of splitLines(segments)) {
    heads.push(index);
    index += line.length;
  }
  return heads;
}

// The segments sung at one place of the text, one per voice that sings the line.
interface Place {
  segments: TimedSegment[];
  // The stand-in length of the segments and of the pause after them, in seconds.
  length: number;
  pause: number;
}

function naturalLength(text: string): number {
  return Math.max(MIN_SEGMENT_SECONDS, segmentWord(text).length * SECONDS_PER_CHARACTER);
}

/**
 * List the places of the lyrics in the order of the text.
 * `resolved` holds every voice's segments, which the places point into.
 */
function documentPlaces(resolved: Record<VoiceId, TimedSegment[]>, lines: DocumentLine[]): Place[] {
  const heads = Object.fromEntries(
    Object.entries(resolved).map(([voice, segments]) => [voice, lineHeads(segments)]),
  );
  const places: Place[] = [];
  for (const line of lines) {
    const ranges = line.voices.flatMap((voice) => {
      const segments = resolved[voice];
      const head = heads[voice]?.[line.indexByVoice[voice]];
      if (!segments || head === undefined) {
        return [];
      }
      const end = heads[voice][line.indexByVoice[voice] + 1] ?? segments.length;
      return [segments.slice(head, end)];
    });
    if (ranges.length === 0) {
      continue;
    }
    for (let k = 0; k < ranges[0].length; k++) {
      const segments = ranges.flatMap((range) => (k < range.length ? [range[k]] : []));
      const { text } = segments[0];
      places.push({
        segments,
        length: naturalLength(text),
        pause: text.endsWith("\n\n")
          ? PAUSE_AFTER_PAGE
          : text.endsWith("\n")
            ? PAUSE_AFTER_LINE
            : 0,
      });
    }
  }
  return places;
}

function placeStart(place: Place): number | undefined {
  return place.segments.find((segment) => segment.start !== undefined)?.start;
}

/**
 * Get when the place's segments have ended and the pause after them has passed.
 */
function placeDone(place: Place): number {
  const start = placeStart(place) ?? 0;
  const ends = place.segments.map((segment) =>
    segment.start === undefined
      ? start + place.length
      : (segment.end ?? segment.start + place.length),
  );
  return Math.max(...ends) + place.pause;
}

/**
 * Time the places from `from` at the pace of their natural lengths, scaled by `scale`.
 * Each segment of a place that has a start keeps it.
 */
function layOutPlaces(places: Place[], from: number, scale: number): void {
  let time = from;
  for (const place of places) {
    const length = place.length * scale;
    for (const segment of place.segments) {
      if (segment.start === undefined) {
        segment.start = time;
        segment.end = time + length;
      }
    }
    time += length + place.pause * scale;
  }
}

function totalLength(places: Place[]): number {
  return places.reduce((sum, place) => sum + place.length + place.pause, 0);
}

// Every voice's segments, each untimed segment of the lyrics with a stand-in start and end.
export interface StandInTimings {
  segmentsByVoice: Record<VoiceId, TimedSegment[]>;
  // When the last stand-in ends, or null when no segment needed one.
  standInsEnd: number | null;
}

/**
 * Give every untimed segment a stand-in start and end, so that lyrics show before they are timed.
 * Untimed lines take their times from the timed lines around them in the text, whichever voice
 * sings those, and go at the pace of singing where there is room.
 * `segmentsByVoice` is left unchanged.
 */
export function withStandInTimings(
  segmentsByVoice: Record<VoiceId, TimedSegment[]>,
  lines: DocumentLine[],
): StandInTimings {
  const resolved = Object.fromEntries(
    Object.entries(segmentsByVoice).map(([voice, segments]) => [voice, resolveStarts(segments)]),
  );
  const standIns = new Set(
    Object.values(resolved).flatMap((segments) =>
      segments.filter((segment) => segment.start === undefined),
    ),
  );
  const places = documentPlaces(resolved, lines);
  const timedPlaces = places.flatMap((place, i) => (placeStart(place) === undefined ? [] : [i]));

  if (timedPlaces.length === 0) {
    layOutPlaces(places, FIRST_START, 1);
  } else {
    // A voice without its own timing for a timed place sings it with the voice that timed it.
    for (const i of timedPlaces) {
      const start = placeStart(places[i])!;
      const timed = places[i].segments.find((segment) => segment.start !== undefined)!;
      for (const segment of places[i].segments) {
        if (segment.start === undefined) {
          segment.start = start;
          segment.end = timed.end;
        }
      }
    }
    const head = places.slice(0, timedPlaces[0]);
    const firstStart = placeStart(places[timedPlaces[0]])!;
    const headLength = totalLength(head);
    const headScale = headLength > firstStart ? firstStart / headLength : 1;
    layOutPlaces(head, firstStart - headLength * headScale, headScale);
    for (let a = 0; a < timedPlaces.length - 1; a++) {
      const run = places.slice(timedPlaces[a] + 1, timedPlaces[a + 1]);
      if (run.length === 0) {
        continue;
      }
      const to = placeStart(places[timedPlaces[a + 1]])!;
      const from = Math.min(placeDone(places[timedPlaces[a]]), to);
      const length = totalLength(run);
      layOutPlaces(run, from, length > to - from ? (to - from) / length : 1);
    }
    const last = timedPlaces[timedPlaces.length - 1];
    layOutPlaces(places.slice(last + 1), placeDone(places[last]), 1);
  }

  for (const segments of Object.values(resolved)) {
    keepStandInsInOrder(segments, standIns);
  }
  const ends = [...standIns].flatMap(({ start, end }) =>
    start === undefined ? [] : [end ?? start],
  );
  return {
    segmentsByVoice: resolved,
    standInsEnd: ends.length > 0 ? Math.max(...ends) : null,
  };
}

/**
 * Get the song duration to lay the preview out with, which runs past the song's end when the
 * stand-ins do.
 */
export function previewDuration({ standInsEnd }: StandInTimings, songDuration: number): number {
  return standInsEnd === null
    ? songDuration
    : Math.max(songDuration, standInsEnd + PAUSE_AFTER_PAGE);
}

/**
 * Move each stand-in that would make the voice go back in time. The times of a voice's untimed
 * lines can come from another voice, which sings in an order of its own.
 */
function keepStandInsInOrder(segments: TimedSegment[], standIns: Set<TimedSegment>): void {
  const move = (segment: TimedSegment, start: number) => {
    const length = (segment.end ?? segment.start!) - segment.start!;
    segment.start = start;
    segment.end = start + length;
  };
  let floor = -Infinity;
  for (const segment of segments) {
    if (segment.start === undefined) {
      continue;
    }
    if (standIns.has(segment) && segment.start < floor) {
      move(segment, floor);
    }
    floor = segment.end ?? segment.start;
  }
  let ceiling = Infinity;
  for (const segment of [...segments].reverse()) {
    if (segment.start === undefined) {
      continue;
    }
    if (standIns.has(segment) && segment.start > ceiling) {
      move(segment, ceiling);
      segment.end = ceiling;
    }
    ceiling = segment.start;
  }
}

/**
 * Get the time the line has fully appeared at, past the centisecond its ASS start is rounded to.
 */
function appearance(line: LyricsLine, screen: LyricsScreen): number {
  return (
    (line.customDisplayStartTime ?? screen.startTimestamp ?? 0) + line.fadeInDuration + FRAME_MARGIN
  );
}

/**
 * Check whether the line is fully shown at `time`.
 */
function isShownAt(line: LyricsLine, screen: LyricsScreen, time: number): boolean {
  const end = (line.customDisplayEndTime ?? screen.endTimestamp) - line.fadeOutDuration;
  return appearance(line, screen) <= time && time < end;
}

/**
 * Get the earliest time the most lines of the page are shown at. That is the whole page, unless
 * a line of the page leaves before another line of the page appears.
 */
function pageTime(screen: LyricsScreen): number {
  const times = sortBy(screen.lines.map((line) => appearance(line, screen)));
  // maxBy keeps the first of the times that tie.
  return maxBy(
    times,
    (time) => screen.lines.filter((line) => isShownAt(line, screen, time)).length,
  )!;
}

// The times of the three frames, or null for a page that does not exist.
export interface PreviewTimes {
  previous: number | null;
  current: number;
  next: number | null;
}

/**
 * Get the times of the frames around the line that starts at segment `headIndex` of `render`:
 * the previous page and the next page as `pageTime` picks them, and the line's own page when the
 * line has appeared.
 * Returns null when the render draws no such line.
 */
export function previewTimes(render: VoiceTrackRender, headIndex: number): PreviewTimes | null {
  const pages = render.screens.filter((screen) => screen.kind === "lyrics");
  for (const [p, page] of pages.entries()) {
    const line = page.lines.find((candidate) => candidate.headIndex === headIndex);
    if (line) {
      return {
        previous: p > 0 ? pageTime(pages[p - 1]) : null,
        current: appearance(line, page),
        next: p < pages.length - 1 ? pageTime(pages[p + 1]) : null,
      };
    }
  }
  return null;
}
