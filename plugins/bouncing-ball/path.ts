// Computes where the ball lands, and how it moves between landings.

import { Layout, rowKey, Scene, sungRuns, SungUnit } from "@/lib/effects";

// Lengths are in script units, and times in seconds.
export const TIMING = {
  // The distance between the bottom of the ball and the top of the row's ink.
  gap: 1,
  maxFlight: 0.45,
  // A hop's height depends on its duration, like that of a ball thrown under this gravity.
  gravity: 600,
  minHeight: 1.5,
  // A longer pause between two syllables starts a new phrase.
  phraseGap: 1,
  entryLead: 0.5,
  entryDistance: 24,
  fadeOut: 0.2,
};

// Where the ball rests on a syllable or a word.
export interface Landing {
  x: number;
  y: number;
  start: number;
  end: number;
  shownFrom: number;
  shownUntil: number;
}

export type BallMove =
  | { kind: "rest"; phrase: number; from: number; until: number; x: number; y: number }
  | {
      kind: "hop";
      phrase: number;
      from: number;
      until: number;
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      height: number;
      fadeIn: boolean;
    }
  | { kind: "fadeOut"; phrase: number; from: number; until: number; x: number; y: number };

export type Hop = Extract<BallMove, { kind: "hop" }>;

export interface BallState {
  phrase: number;
  x: number;
  y: number;
  opacity: number;
}

/**
 * Get each voice's landings in singing order, with one for each sung syllable or word.
 * The ball rests above the highest ink of the row, so its height doesn't depend on the letters.
 */
export function ballLandings(
  scene: Scene,
  layout: Layout,
  radius: number,
  landOn: SungUnit = "syllable",
): Landing[][] {
  // The ball doesn't land on count-in marks,
  // since one can start before the previous line has ended.
  const targets = sungRuns(scene, layout, landOn);
  const rowTops = new Map<string, number>();
  for (const index of targets.flat()) {
    const key = rowKey(scene.syllables[index]);
    rowTops.set(key, Math.min(rowTops.get(key) ?? Infinity, layout.boxes[index]!.y0));
  }
  // A segment shown in two places only has a landing where it is shown while it is sung.
  const chosen = new Map<number, { voice: number; landing: Landing }>();
  for (const target of targets) {
    const first = scene.syllables[target[0]];
    const last = scene.syllables[target[target.length - 1]];
    const boxes = target.map((index) => layout.boxes[index]!);
    const { shownFrom, shownUntil } = scene.lines[first.line];
    const shownWhenSung = shownFrom <= first.start && first.start < shownUntil;
    if (chosen.has(first.segment) && !shownWhenSung) {
      continue;
    }
    const x0 = Math.min(...boxes.map((box) => box.x0));
    const x1 = Math.max(...boxes.map((box) => box.x1));
    chosen.set(first.segment, {
      voice: first.voice,
      landing: {
        x: (x0 + x1) / 2,
        y: rowTops.get(rowKey(first))! - TIMING.gap - radius,
        start: first.start,
        end: last.end,
        shownFrom,
        shownUntil,
      },
    });
  }
  const voices = new Map<number, Landing[]>();
  for (const { voice, landing } of chosen.values()) {
    voices.set(voice, [...(voices.get(voice) ?? []), landing]);
  }
  return [...voices.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, landings]) => landings.sort((a, b) => a.start - b.start));
}

function hopHeight(seconds: number, maxHeight: number): number {
  const height = (TIMING.gravity * seconds * seconds) / 8;
  return Math.min(maxHeight, Math.max(TIMING.minHeight, height));
}

/**
 * Check whether the ball fades out and enters again between two landings, instead of hopping.
 * It also does when the next row isn't shown before its syllable starts.
 */
function startsPhrase(landing: Landing, next: Landing): boolean {
  return next.start - landing.end > TIMING.phraseGap || next.shownFrom >= next.start;
}

/**
 * Compute the ball's moves over one voice's landings, which are ordered by start.
 * The ball lands on each syllable as it starts.
 * It hops as late as possible, so that it rests during a held note.
 */
export function ballPath(landings: Landing[], maxHeight: number): BallMove[] {
  const moves: BallMove[] = [];
  let phrase = -1;
  landings.forEach((landing, i) => {
    const previous = landings[i - 1];
    if (!previous || startsPhrase(previous, landing)) {
      phrase++;
      const appears = Math.max(landing.start - TIMING.entryLead, landing.shownFrom);
      if (appears < landing.start) {
        moves.push({
          kind: "hop",
          phrase,
          from: appears,
          until: landing.start,
          x0: landing.x - TIMING.entryDistance,
          y0: landing.y,
          x1: landing.x,
          y1: landing.y,
          height: hopHeight(landing.start - appears, maxHeight),
          fadeIn: true,
        });
      }
    }
    const { x, y } = landing;
    const next = landings[i + 1];
    if (next && !startsPhrase(landing, next)) {
      const takeoff = Math.max(next.start - TIMING.maxFlight, landing.start, next.shownFrom);
      if (takeoff > landing.start) {
        moves.push({ kind: "rest", phrase, from: landing.start, until: takeoff, x, y });
      }
      moves.push({
        kind: "hop",
        phrase,
        from: takeoff,
        until: next.start,
        x0: x,
        y0: y,
        x1: next.x,
        y1: next.y,
        height: hopHeight(next.start - takeoff, maxHeight),
        fadeIn: false,
      });
      return;
    }
    const restsUntil = Math.min(Math.max(landing.end, landing.start + 0.1), landing.shownUntil);
    moves.push({ kind: "rest", phrase, from: landing.start, until: restsUntil, x, y });
    moves.push({
      kind: "fadeOut",
      phrase,
      from: restsUntil,
      until: restsUntil + TIMING.fadeOut,
      x,
      y,
    });
  });
  return moves.sort((a, b) => a.from - b.from);
}

/**
 * Get the ball's position at time t of a hop.
 */
export function hopPosition(hop: Hop, t: number): { x: number; y: number } {
  const u = Math.min(1, Math.max(0, (t - hop.from) / (hop.until - hop.from)));
  return {
    x: hop.x0 + (hop.x1 - hop.x0) * u,
    y: hop.y0 + (hop.y1 - hop.y0) * u - 4 * hop.height * u * (1 - u),
  };
}

function stateAt(move: BallMove, t: number): BallState {
  const u = (t - move.from) / (move.until - move.from);
  if (move.kind === "hop") {
    // A ball that enters is fully visible at the top of its hop.
    return {
      phrase: move.phrase,
      ...hopPosition(move, t),
      opacity: move.fadeIn ? Math.min(1, 2 * u) : 1,
    };
  }
  const { phrase, x, y } = move;
  return { phrase, x, y, opacity: move.kind === "fadeOut" ? 1 - u : 1 };
}

/**
 * Get one voice's balls that are visible at time t.
 * There are two when one phrase's ball fades out while the next one enters.
 */
export function ballsAt(moves: BallMove[], t: number): BallState[] {
  let after = 0;
  let end = moves.length;
  while (after < end) {
    const middle = (after + end) >> 1;
    if (moves[middle].from <= t) {
      after = middle + 1;
    } else {
      end = middle;
    }
  }
  const states: BallState[] = [];
  // Moves only overlap when a ball fades out while the next one enters,
  // so checking the last few moves is enough.
  for (let i = after - 1; i >= Math.max(0, after - 3); i--) {
    if (t < moves[i].until) {
      states.unshift(stateAt(moves[i], t));
    }
  }
  return states;
}
