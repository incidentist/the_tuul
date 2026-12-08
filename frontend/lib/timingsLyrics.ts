// The lyrics a timings.txt file carries, since each of its syllables holds its own text.

import { sortBy } from "lodash-es";
import { joinLyrics, parseLyrics } from "./timing";
import { TimedSegment, splitLines } from "./timedSegments";
import {
  DEFAULT_VOICE_ID,
  TAG_PATTERN,
  VoiceId,
  parseAnnotatedLyrics,
  parseMembers,
} from "./voices";

// The lines of every voice in the order of the lyrics.
// Each line is given by its index among the lines of its voice.
// "page" stands for a blank row of the lyrics.
export type LineOrder = ({ voice: VoiceId; line: number } | "page")[];

const MARKUP_ONLY = /^[\s/_|]*$/;

/**
 * Read the order of the lines from the lyrics.
 * A row tagged with several voices gives a line to each voice,
 * in the order of the voices' first appearance in the lyrics,
 * so that `[Anna+Ben]` and `[Ben+Anna]` give the same order.
 */
export function lyricsOrder(lyricText: string): LineOrder {
  const { voices } = parseAnnotatedLyrics(lyricText);
  const order: LineOrder = [];
  const counts = new Map<VoiceId, number>();
  let members: VoiceId[] = [DEFAULT_VOICE_ID];
  for (const row of lyricText.split("\n")) {
    const match = row.match(TAG_PATTERN);
    const tag = match ? parseMembers(match[1]) : [];
    if (tag.length > 0) {
      members = tag;
    }
    const content = match ? row.slice(match[0].length) : row;
    if (content.trim() === "") {
      if (!match) {
        order.push("page");
      }
      continue;
    }
    if (MARKUP_ONLY.test(content)) {
      continue;
    }
    for (const voice of sortBy(members, (member) => voices.indexOf(member))) {
      const line = counts.get(voice) ?? 0;
      counts.set(voice, line + 1);
      order.push({ voice, line });
    }
  }
  return order;
}

interface LyricsLine {
  voices: VoiceId[];
  text: string;
  spacersBefore: number;
  spacersAfter: number;
}

type LyricsRow = { voices: VoiceId[]; text: string } | "page";

/**
 * Write the lyrics cut into the voices' segments, with the voices' lines in the given order.
 * Copies of a line or a spacer that follow each other in different voices are merged into one row,
 * such as `[Anna+Ben]`, so that lyrics written that way come back unchanged.
 */
export function lyricsOf(voices: Record<VoiceId, TimedSegment[]>, order: LineOrder): string {
  const names = Object.keys(voices);
  if (names.length === 1 && names[0] === DEFAULT_VOICE_ID) {
    return joinLyrics(voices[DEFAULT_VOICE_ID]);
  }

  const linesByVoice = new Map(names.map((voice) => [voice, splitLines(voices[voice])]));
  const lines: (LyricsLine | "page")[] = [];
  for (const item of order) {
    if (item === "page") {
      lines.push("page");
      continue;
    }
    const voiceLines = linesByVoice.get(item.voice) ?? [];
    const line = voiceLines[item.line];
    // A line of textless syllables after the voice's last word has no place in the lyrics.
    if (!line || lineText(line) === "") {
      continue;
    }
    const lastOfPage =
      item.line === voiceLines.length - 1 || line[line.length - 1].text.endsWith("\n\n");
    const copy: LyricsLine = {
      voices: [item.voice],
      text: lineText(line),
      spacersBefore: line[0].spacersBefore ?? 0,
      spacersAfter: lastOfPage ? (line[0].spacersAfter ?? 0) : 0,
    };
    const last = lines[lines.length - 1];
    if (
      last !== undefined &&
      last !== "page" &&
      last.text === copy.text &&
      last.spacersBefore === copy.spacersBefore &&
      last.spacersAfter === copy.spacersAfter &&
      !last.voices.includes(item.voice)
    ) {
      last.voices.push(item.voice);
    } else {
      lines.push(copy);
    }
  }

  const rows: LyricsRow[] = [];
  const push = (row: LyricsRow) => {
    const last = rows[rows.length - 1];
    if (
      row !== "page" &&
      last !== undefined &&
      last !== "page" &&
      last.text === row.text &&
      !row.voices.some((voice) => last.voices.includes(voice))
    ) {
      last.voices.push(...row.voices);
    } else {
      rows.push(row === "page" ? row : { ...row, voices: [...row.voices] });
    }
  };
  for (const line of lines) {
    if (line === "page") {
      push("page");
      continue;
    }
    const spacer = { voices: line.voices, text: "/" };
    for (let i = 0; i < line.spacersBefore; i++) {
      push(spacer);
    }
    push({ voices: line.voices, text: line.text });
    for (let i = 0; i < line.spacersAfter; i++) {
      push(spacer);
    }
  }

  // A tag lists its voices in the order of each voice's first line,
  // so that the lyrics read back give the voices in the same order.
  const firstNamed = [...new Set(order.flatMap((item) => (item === "page" ? [] : [item.voice])))];
  const out: string[] = [];
  let tag: string | undefined;
  let pageBreak = false;
  for (const row of rows) {
    if (row === "page") {
      pageBreak ||= out.length > 0;
      continue;
    }
    if (pageBreak) {
      out.push("");
      pageBreak = false;
    }
    const rowTag = `[${sortBy(row.voices, (voice) => firstNamed.indexOf(voice)).join("+")}]`;
    if (rowTag !== tag) {
      out.push(rowTag);
      tag = rowTag;
    }
    out.push(row.text);
  }
  return out.join("\n");
}

function lineText(line: TimedSegment[]): string {
  return line
    .map(({ text }) => text)
    .join("")
    .replace(/\n+$/, "");
}

/**
 * Whether the lyrics cut into the same segments as the voices they name, whatever their formatting.
 * Files once carried voices that had left the lyrics, so a voice the lyrics don't name doesn't count,
 * unless the lyrics name none at all.
 */
export function lyricsMatch(lyricText: string, voices: Record<VoiceId, TimedSegment[]>): boolean {
  const { voices: lyricVoices, lyricTextByVoice } = parseAnnotatedLyrics(lyricText);
  if (lyricVoices.length === 0) return Object.keys(voices).length === 0;
  return lyricVoices.every((voice) => {
    const cut = parseLyrics(lyricTextByVoice[voice] ?? "", true);
    const segments = voices[voice] ?? [];
    return (
      voice in voices &&
      cut.length === segments.length &&
      cut.every(
        (segment, i) =>
          segment.text === segments[i].text &&
          (segment.spacersBefore ?? 0) === (segments[i].spacersBefore ?? 0) &&
          (segment.spacersAfter ?? 0) === (segments[i].spacersAfter ?? 0),
      )
    );
  });
}
