// The Edit tab's sections of every voice, applied to the lyrics and the timings.
// A line can move or be copied from one voice's section to another's.
// That only changes the voice tags in the lyrics around it: the words, blank lines and order stay.

import { sortBy } from "lodash-es";
import { joinLyrics, parseLyrics } from "./timing";
import { TimedSegment, relabel, splitLines } from "./timedSegments";
import { TimingsTextError, keepReviewFlags } from "./timingsText";
import {
  DEFAULT_VOICE_ID,
  TAG_PATTERN,
  VoiceId,
  parseAnnotatedLyrics,
  parseMembers,
} from "./voices";

export const PAGES_FOLLOW_LYRICS =
  "Pages follow the blank lines in the lyrics, so some lines are on a different page than in your edit.";

export const NOT_IN_LYRICS_HERE =
  "This line isn't at this place in the lyrics. Change its words and row breaks in the Lyrics tab, and move it to another voice only where it is sung.";

export const REPEATED_LINE =
  "This line repeats nearby, and its times don't tell which one it is. Keep the times it had, or change its voice in the Lyrics tab.";

export const LAYOUT_IN_LYRICS =
  "Edit the blank lines and spacers in the Lyrics tab, since the song has several voices.";

export interface VoiceSectionsEdit {
  lyricText: string;
  segmentsByVoice: Record<VoiceId, TimedSegment[]>;
  warnings: string[];
}

export interface SectionRows {
  // The editor row of each line of a voice, spacers left out.
  lineRows: Record<VoiceId, number[]>;
  voiceRows: Record<VoiceId, number>;
}

// A row of the lyrics, with the voices it went to before the edit.
interface LyricsRow {
  index: number;
  raw: string;
  kind: "blank" | "tag" | "lyric" | "markup";
  // The members that the row's own tag names, if it has one.
  tag?: VoiceId[];
  content: string;
  members: VoiceId[];
  // The text that a line of segments writes when it matches this row. Empty for other rows.
  key: string;
}

// A row of separators only, such as the `/` of a spacer.
const MARKUP_ONLY = /^[\s/_|]*$/;

/**
 * Apply the sections of every voice to the lyrics and the segments.
 * `sections` holds each voice's segments as parsed from the Edit tab, and `stored` the ones they
 * replace. A line that leaves one voice's section for another's has to keep its place in the song.
 * Throws when the sections change anything else in the lyrics.
 */
export function applyVoiceSections(
  lyricText: string,
  stored: Record<VoiceId, TimedSegment[]>,
  sections: Record<VoiceId, TimedSegment[]>,
  rows: SectionRows,
): VoiceSectionsEdit {
  const { voices, lyricTextByVoice } = parseAnnotatedLyrics(lyricText);
  for (const voice of Object.keys(sections)) {
    if (!voices.includes(voice)) {
      throw new TimingsTextError(
        rows.voiceRows[voice] ?? 1,
        `The lyrics have no voice "${voice}". Voices come from the tags in the Lyrics tab.`,
      );
    }
  }
  const missing = voices.find((voice) => !(voice in sections));
  if (missing !== undefined) {
    throw new Error(
      `The voice "${missing}" has no section. Voices come from the tags in the Lyrics tab.`,
    );
  }

  const sameLyrics = voices.every(
    (voice) =>
      joinLyrics(sections[voice]) === joinLyrics(parseLyrics(lyricTextByVoice[voice] ?? "", true)),
  );
  if (sameLyrics) {
    return {
      lyricText,
      segmentsByVoice: Object.fromEntries(
        voices.map((voice) => [voice, keepReviewFlags(stored[voice] ?? [], sections[voice])]),
      ),
      warnings: [],
    };
  }

  const lyricsRows = rowsOf(lyricText);
  const lyricRows = lyricsRows.filter(({ kind }) => kind === "lyric");
  const storedAt = storedLinesByRow(voices, lyricRows, stored);
  const typedByVoice = Object.fromEntries(
    voices.map((voice) => [voice, splitLines(sections[voice])]),
  );
  const pickedRows = Object.fromEntries(
    voices.map((voice) => [
      voice,
      pickRows(voice, typedByVoice[voice], lyricRows, storedAt, rows.lineRows[voice] ?? []),
    ]),
  );

  const membersAt = new Map<number, VoiceId[]>();
  for (const voice of voices) {
    for (const row of pickedRows[voice]) {
      membersAt.set(row.index, [...(membersAt.get(row.index) ?? []), voice]);
    }
  }
  for (const row of lyricRows) {
    if (!membersAt.has(row.index)) {
      throw new Error(
        `The line "${row.content.trim()}" would leave every voice. Remove lines in the Lyrics tab.`,
      );
    }
  }
  for (const row of lyricsRows.filter(({ kind }) => kind === "markup")) {
    membersAt.set(row.index, markupMembers(row, lyricsRows, membersAt));
  }
  const retagged = lyricsRows.some(
    (row) => membersAt.has(row.index) && !sameSet(row.members, membersAt.get(row.index)!),
  );

  const newText = retag(lyricsRows, membersAt, voices);
  const newLyrics = parseAnnotatedLyrics(newText);
  const warnings: string[] = [];
  const segmentsByVoice: Record<VoiceId, TimedSegment[]> = {};
  for (const voice of voices) {
    const lyric = parseLyrics(newLyrics.lyricTextByVoice[voice] ?? "", true);
    const flagged = typedByVoice[voice].flatMap((line, k) =>
      keepLineFlags(sourceLine(voice, pickedRows[voice][k], line, storedAt), line),
    );
    if (
      lyric.length !== flagged.length ||
      lyric.some((segment, i) => withoutBreaks(segment.text) !== withoutBreaks(flagged[i].text))
    ) {
      throw new Error(
        "This edit can't be written as voice tags. Change the voice tags in the Lyrics tab.",
      );
    }
    const layoutMoved = lyric.some(
      (segment, i) =>
        segment.text !== flagged[i].text ||
        (segment.spacersBefore ?? 0) !== (flagged[i].spacersBefore ?? 0) ||
        (segment.spacersAfter ?? 0) !== (flagged[i].spacersAfter ?? 0),
    );
    if (layoutMoved && !retagged) {
      throw new Error(LAYOUT_IN_LYRICS);
    }
    if (layoutMoved && !warnings.includes(PAGES_FOLLOW_LYRICS)) {
      warnings.push(PAGES_FOLLOW_LYRICS);
    }
    segmentsByVoice[voice] = flagged.map((segment, i) => relabel(segment, lyric[i]));
  }
  return { lyricText: newText, segmentsByVoice, warnings };
}

/**
 * Split the lyrics into rows, each with the voices that `parseAnnotatedLyrics` gives its content.
 */
function rowsOf(lyricText: string): LyricsRow[] {
  let members: VoiceId[] = [DEFAULT_VOICE_ID];
  return lyricText.split("\n").map((raw, index) => {
    const match = raw.match(TAG_PATTERN);
    const tag = match ? parseMembers(match[1]) : undefined;
    if (tag && tag.length > 0) {
      members = tag;
    }
    const content = match ? raw.slice(match[0].length) : raw;
    const kind =
      content.trim() === ""
        ? match
          ? "tag"
          : "blank"
        : MARKUP_ONLY.test(content)
          ? "markup"
          : "lyric";
    return {
      index,
      raw,
      kind,
      tag,
      content,
      members,
      key: kind === "lyric" ? lineText(parseLyrics(content, true)) : "",
    };
  });
}

/**
 * Map each voice's stored lines to the lyric rows they come from.
 * A voice with a different number of lines than rows gets no entry, so its flags are dropped.
 */
function storedLinesByRow(
  voices: VoiceId[],
  lyricRows: LyricsRow[],
  stored: Record<VoiceId, TimedSegment[]>,
): Map<VoiceId, Map<number, TimedSegment[]>> {
  const byVoice = new Map<VoiceId, Map<number, TimedSegment[]>>();
  for (const voice of voices) {
    const own = lyricRows.filter(({ members }) => members.includes(voice));
    const lines = splitLines(stored[voice] ?? []);
    if (lines.length === own.length) {
      byVoice.set(voice, new Map(own.map((row, k) => [row.index, lines[k]])));
    }
  }
  return byVoice;
}

/**
 * Find the lyric row of each line of the voice's section, in order.
 * Rows that the voice already sings count most, then rows whose times the line kept.
 * Throws when a line has no row, or several rows that fit equally well.
 */
function pickRows(
  voice: VoiceId,
  typed: TimedSegment[][],
  lyricRows: LyricsRow[],
  storedAt: Map<VoiceId, Map<number, TimedSegment[]>>,
  lineRows: number[],
): LyricsRow[] {
  const m = typed.length;
  const n = lyricRows.length;
  if (m === 0) {
    return [];
  }
  // Keeping one more of the voice's own rows outweighs any number of matching times.
  const kept = m + 1;
  const weights = typed.map((line) => {
    const key = lineText(line);
    return lyricRows.map((row) => {
      if (row.key !== key) {
        return -Infinity;
      }
      const sameTimes = row.members.some((member) => {
        const storedLine = storedAt.get(member)?.get(row.index);
        return storedLine !== undefined && sameTimings(storedLine, line);
      });
      return (row.members.includes(voice) ? kept : 0) + (sameTimes ? 1 : 0);
    });
  });

  // before[k][j] is the best total weight of lines 0 to k with line k on row j,
  // and after[k][j] the best total weight of lines k to m - 1 with line k on row j.
  const before = weights.map((row) => [...row]);
  for (let k = 1; k < m; k++) {
    let best = -Infinity;
    for (let j = 0; j < n; j++) {
      before[k][j] = weights[k][j] + best;
      best = Math.max(best, before[k - 1][j]);
    }
  }
  const after = weights.map((row) => [...row]);
  for (let k = m - 2; k >= 0; k--) {
    let best = -Infinity;
    for (let j = n - 1; j >= 0; j--) {
      after[k][j] = weights[k][j] + best;
      best = Math.max(best, after[k + 1][j]);
    }
  }

  const total = Math.max(...before[m - 1]);
  if (total === -Infinity) {
    const k = before.findIndex((row) => Math.max(...row) === -Infinity);
    throw new TimingsTextError(lineRows[k] ?? 1, NOT_IN_LYRICS_HERE);
  }
  return typed.map((_, k) => {
    const best = lyricRows.filter(
      (_, j) => weights[k][j] > -Infinity && before[k][j] + after[k][j] - weights[k][j] === total,
    );
    if (best.length > 1) {
      throw new TimingsTextError(lineRows[k] ?? 1, REPEATED_LINE);
    }
    return best[0];
  });
}

/**
 * Get the voices of a markup row, such as a spacer.
 * It moves with the lyric line next to it if they had the same voices.
 * A blank row or a tag row between them keeps them apart.
 */
function markupMembers(
  row: LyricsRow,
  rows: LyricsRow[],
  membersAt: Map<number, VoiceId[]>,
): VoiceId[] {
  const neighbour = (step: number): LyricsRow | undefined => {
    for (let i = row.index + step; i >= 0 && i < rows.length; i += step) {
      if (rows[i].kind === "lyric") {
        return rows[i];
      }
      if (rows[i].kind !== "markup") {
        return undefined;
      }
    }
    return undefined;
  };
  const line = [neighbour(-1), neighbour(1)].find(
    (other) => other !== undefined && sameSet(other.members, row.members),
  );
  return line ? membersAt.get(line.index)! : row.members;
}

/**
 * Rewrite the voice tags so that each content row goes to the voices in `membersAt`.
 * A tag on the row itself, or on its own row just before it, is rewritten.
 * Otherwise a tag row is added before it.
 */
function retag(rows: LyricsRow[], membersAt: Map<number, VoiceId[]>, voices: VoiceId[]): string {
  const tagOf = (members: VoiceId[]) =>
    `[${sortBy(members, (voice) => voices.indexOf(voice)).join("+")}]`;
  const out: string[] = [];
  let current: VoiceId[] = [DEFAULT_VOICE_ID];
  // The last tag row since the last content row, which picks the voices of the next one.
  let pending: { at: number; row: LyricsRow } | undefined;
  for (const row of rows) {
    if (row.kind === "blank") {
      out.push(row.raw);
      continue;
    }
    if (row.kind === "tag") {
      out.push(row.raw);
      pending = { at: out.length - 1, row };
      if (row.tag!.length > 0) {
        current = row.tag!;
      }
      continue;
    }
    const wanted = membersAt.get(row.index)!;
    if (row.tag !== undefined) {
      const named = row.tag.length > 0 ? row.tag : current;
      out.push(sameSet(named, wanted) ? row.raw : `${tagOf(wanted)} ${row.content}`);
    } else if (sameSet(current, wanted)) {
      out.push(row.raw);
    } else {
      if (pending) {
        out[pending.at] = tagOf(wanted);
      } else {
        out.push(tagOf(wanted));
      }
      out.push(row.raw);
    }
    current = wanted;
    pending = undefined;
  }
  return out.join("\n");
}

/**
 * Find the stored line that a line of the voice's section takes its review flags from.
 * That is the voice's own line on that row, or else the line whose times it kept.
 */
function sourceLine(
  voice: VoiceId,
  row: LyricsRow,
  line: TimedSegment[],
  storedAt: Map<VoiceId, Map<number, TimedSegment[]>>,
): TimedSegment[] {
  const lineOf = (member: VoiceId) => storedAt.get(member)?.get(row.index);
  if (row.members.includes(voice)) {
    return lineOf(voice) ?? [];
  }
  const matching = row.members.map(lineOf).find((other) => other && sameTimings(other, line));
  return matching ?? lineOf(row.members[0]) ?? [];
}

/**
 * Copy the stored line's review flags to the segments that kept their text and times.
 * Line breaks at the end of a text don't count,
 * since a moved line can end a page in one voice only.
 */
function keepLineFlags(stored: TimedSegment[], line: TimedSegment[]): TimedSegment[] {
  const flagged = keepReviewFlags(
    stored.map((segment) => ({ ...segment, text: withoutBreaks(segment.text) })),
    line.map((segment) => ({ ...segment, text: withoutBreaks(segment.text) })),
  );
  return line.map((segment, i) =>
    flagged[i].review ? { ...segment, review: flagged[i].review } : segment,
  );
}

function sameTimings(a: TimedSegment[], b: TimedSegment[]): boolean {
  const same = (x?: number, y?: number) =>
    x === undefined || y === undefined ? x === y : Math.round(x * 100) === Math.round(y * 100);
  return (
    a.length === b.length && a.every((s, i) => same(s.start, b[i].start) && same(s.end, b[i].end))
  );
}

function lineText(line: { text: string }[]): string {
  return withoutBreaks(line.map(({ text }) => text).join(""));
}

function withoutBreaks(text: string): string {
  return text.replace(/\n+$/, "");
}

function sameSet(a: VoiceId[], b: VoiceId[]): boolean {
  return a.length === b.length && a.every((voice) => b.includes(voice));
}
