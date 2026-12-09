// The Lyrics tab's preview of the pages around the cursor's line.

import { max, maxBy, min, sortBy } from "lodash-es";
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
 * A spacer belongs to the line below it when no blank line comes between the two,
 * as `parseLyrics` counts spacers.
 * A tag line belongs to the line below it, and so do the lines of `text` between the two.
 */
export function documentLines(text: string): DocumentLine[] {
  const lines: DocumentLine[] = [];
  const counts: Record<VoiceId, number> = {};
  let members: VoiceId[] = [DEFAULT_VOICE_ID];
  let from = 0;
  // The start of the spacers and tag lines that belong to the next line.
  let pendingFrom: number | null = null;
  // The start of the first tag line since the last lyric line.
  let tagFrom: number | null = null;
  for (const rawLine of text.split("\n")) {
    const match = rawLine.match(TAG_PATTERN);
    if (match) {
      const tagged = parseMembers(match[1]);
      if (tagged.length > 0) {
        members = tagged;
      }
    }
    const content = match ? rawLine.slice(match[0].length) : rawLine;
    const holdsLyrics = /[^\s/_|]/.test(content);
    if (holdsLyrics) {
      const indexByVoice: Record<VoiceId, number> = {};
      for (const voice of members) {
        indexByVoice[voice] = counts[voice] ?? 0;
        counts[voice] = indexByVoice[voice] + 1;
      }
      lines.push({ from: pendingFrom ?? from, voices: members, indexByVoice });
      pendingFrom = null;
      tagFrom = null;
    } else if (!match && !content.includes("/")) {
      // A blank line, or a line of markup without a slash, breaks the page.
      // A spacer above the break belongs to the line above,
      // unless a tag line comes before the spacer.
      pendingFrom = tagFrom;
    } else {
      pendingFrom ??= from;
      if (match) {
        tagFrom ??= from;
      }
    }
    from += rawLine.length + 1;
  }
  return lines;
}

/**
 * Get the lyric line at `offset`.
 * An offset on a line of the text that belongs to no lyric line, such as a blank line or a spacer
 * at the bottom of a page, gives the lyric line above.
 * An offset above every lyric line gives the first lyric line.
 */
export function lineAt(lines: DocumentLine[], offset: number): DocumentLine | null {
  return lines.findLast((line) => line.from <= offset) ?? lines[0] ?? null;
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
  // The stand-in length of the segments, in seconds.
  length: number;
  // The stand-in pause after the segments, in seconds.
  pause: number;
}

function naturalLength(text: string): number {
  return Math.max(MIN_SEGMENT_SECONDS, segmentWord(text).length * SECONDS_PER_CHARACTER);
}

/**
 * List the places of the lyrics in the order of the text.
 * The places point into the segments of `segmentsByVoice`.
 */
function documentPlaces(
  segmentsByVoice: Record<VoiceId, TimedSegment[]>,
  lines: DocumentLine[],
): Place[] {
  const heads = Object.fromEntries(
    Object.entries(segmentsByVoice).map(([voice, segments]) => [voice, lineHeads(segments)]),
  );
  const places: Place[] = [];
  for (const line of lines) {
    const ranges = line.voices.flatMap((voice) => {
      const segments = segmentsByVoice[voice];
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
 * Every segment of `place` must have a start.
 */
function placeDone(place: Place): number {
  const ends = place.segments.map((segment) => segment.end ?? segment.start! + place.length);
  return Math.max(...ends) + place.pause;
}

/**
 * Time the untimed places from `from`, at the pace of their natural lengths scaled by `scale`.
 */
function layOutPlaces(places: Place[], from: number, scale: number): void {
  let time = from;
  for (const place of places) {
    const length = place.length * scale;
    for (const segment of place.segments) {
      segment.start = time;
      segment.end = time + length;
    }
    time += length + place.pause * scale;
  }
}

function totalLength(places: Place[]): number {
  return places.reduce((sum, place) => sum + place.length + place.pause, 0);
}

/**
 * Time the untimed places from `from` at the pace of their natural lengths,
 * or faster when that pace would run past `to`.
 */
function fitPlaces(places: Place[], from: number, to: number): void {
  const length = totalLength(places);
  layOutPlaces(places, from, length > to - from ? (to - from) / length : 1);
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
    // At a timed place, a voice without a timing of its own
    // takes the start and end of the timed segment.
    for (const i of timedPlaces) {
      const timed = places[i].segments.find((segment) => segment.start !== undefined)!;
      for (const segment of places[i].segments) {
        if (segment.start === undefined) {
          segment.start = timed.start;
          segment.end = timed.end;
        }
      }
    }
    const firstStart = placeStart(places[timedPlaces[0]])!;
    const head = places.slice(0, timedPlaces[0]);
    fitPlaces(head, Math.max(0, firstStart - totalLength(head)), firstStart);
    for (let k = 1; k < timedPlaces.length; k++) {
      const [before, after] = [timedPlaces[k - 1], timedPlaces[k]];
      const to = placeStart(places[after])!;
      fitPlaces(places.slice(before + 1, after), Math.min(placeDone(places[before]), to), to);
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
  let floor = -Infinity;
  for (const segment of segments) {
    if (segment.start === undefined) {
      continue;
    }
    if (standIns.has(segment) && segment.start < floor) {
      segment.end = floor + (segment.end ?? segment.start) - segment.start;
      segment.start = floor;
    }
    floor = segment.end ?? segment.start;
  }
  let ceiling = Infinity;
  for (const segment of [...segments].reverse()) {
    if (segment.start === undefined) {
      continue;
    }
    if (standIns.has(segment) && segment.start > ceiling) {
      segment.start = ceiling;
      segment.end = ceiling;
    }
    ceiling = segment.start;
  }
}

/**
 * Get the time the line has fully appeared at, past the centisecond its ASS start is rounded to.
 */
function appearedAt(line: LyricsLine, screen: LyricsScreen): number {
  return (
    (line.customDisplayStartTime ?? screen.startTimestamp ?? 0) + line.fadeInDuration + FRAME_MARGIN
  );
}

/**
 * Check whether the line is fully shown at `time`.
 */
function isShownAt(line: LyricsLine, screen: LyricsScreen, time: number): boolean {
  const end = (line.customDisplayEndTime ?? screen.endTimestamp) - line.fadeOutDuration;
  return appearedAt(line, screen) <= time && time < end;
}

/**
 * Get the earliest time the most lines of the page are shown at. That is the whole page, unless
 * a line of the page leaves before another line of the page appears.
 */
function pageTime(screen: LyricsScreen): number {
  const times = sortBy(screen.lines.map((line) => appearedAt(line, screen)));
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

function lyricsPages(render: VoiceTrackRender): LyricsScreen[] {
  return render.screens.filter((screen) => screen.kind === "lyrics");
}

/**
 * Get the times of the frames around the line that starts at segment `headIndex` of `render`.
 * The current frame shows the line's page when the line has appeared.
 * The previous frame shows the latest page before the current frame,
 * and the next frame shows the earliest page after the current frame,
 * out of the pages of every voice in `renders`.
 * A page is placed at its `pageTime`.
 * The line's own page is never the previous or the next page.
 * Returns null when `render` draws no such line.
 */
export function previewTimes(
  renders: VoiceTrackRender[],
  render: VoiceTrackRender,
  headIndex: number,
): PreviewTimes | null {
  for (const page of lyricsPages(render)) {
    const line = page.lines.find((candidate) => candidate.headIndex === headIndex);
    if (line) {
      const current = appearedAt(line, page);
      const pageTimes = renders.flatMap((other) =>
        lyricsPages(other).flatMap((candidate) =>
          candidate === page ? [] : [pageTime(candidate)],
        ),
      );
      return {
        previous: max(pageTimes.filter((time) => time < current)) ?? null,
        current,
        next: min(pageTimes.filter((time) => time > current)) ?? null,
      };
    }
  }
  return null;
}
