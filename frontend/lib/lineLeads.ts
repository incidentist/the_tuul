import type { LyricsLine, LyricsScreen, Timestamp } from "./timing";

// The minimum lead, in typical syllables.
const MIN_LEAD_SYLLABLES = 6;

/**
 * Get the median length of the sung syllables on every lyrics screen, count-ins left out.
 * The two halves of a syllable split by a row break count as one syllable.
 * A syllable that ends no later than it starts, such as one timed past the song's end, is left out.
 */
export function typicalSyllable(screensByVoice: LyricsScreen[][]): Timestamp {
  const lengths: Timestamp[] = [];
  for (const line of lyricsLines(screensByVoice.flat())) {
    for (const segment of line.segments.filter(({ countIn }) => !countIn)) {
      const length = (segment.endTimestamp ?? segment.timestamp) - segment.timestamp;
      if (segment.rowStart === "wrapInSyllable" && lengths.length > 0) {
        lengths[lengths.length - 1] += length;
      } else {
        lengths.push(length);
      }
    }
  }
  const sorted = lengths.filter((length) => length > 0).sort((a, b) => a - b);
  if (sorted.length === 0) {
    return 0;
  }
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Get the shortest time a line should be shown before its first sung syllable.
 */
export function minimumLead(screensByVoice: LyricsScreen[][]): Timestamp {
  return MIN_LEAD_SYLLABLES * typicalSyllable(screensByVoice);
}

/**
 * Get the lines of the lyrics screens that have segments, in order.
 */
function lyricsLines(screens: LyricsScreen[]): LyricsLine[] {
  return screens
    .filter(({ kind }) => kind === "lyrics")
    .flatMap(({ lines }) => lines)
    .filter(({ segments }) => segments.length > 0);
}
