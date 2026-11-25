import {
  Box,
  boxesOverlap,
  boxUnion,
  choice,
  color,
  defineEffect,
  Layout,
  noise,
  number,
  Scene,
  Sprite,
} from "@/lib/effects";
import smokeShader from "./smoke.frag?raw";

// The number of lines that the shader can draw at once.
const MAX_LINES = 12;

// The longest exit, in seconds.
// The app draws every leaving line for this long, so the effect hides those whose smoke is gone.
const MAX_DURATION = 3;

// How far an outline or a shadow reaches from a line's ink, in script units.
const MARGIN = 10;

// Subtitle times are rounded to the centisecond, so a line can leave up to this much earlier.
const ROUNDING = 0.01;

// The share of the exit that the sweep takes.
const SWEEP = 0.35;

// The share of the exit that the sweep takes when another line appears at the same height.
const SHORT_SWEEP = 0.1;

export interface LeavingLine {
  // The syllables that draw something.
  syllables: number[];
  // Where the line is read from. It doesn't reach into a line that leaves at the same time.
  box: Box;
  start: number;
  // When the smoke is gone. It is earlier if another line at the same height leaves before that.
  end: number;
  // True when another line appears in the same place before the end. False when none does.
  isReplaced: boolean;
  seed: number;
}

type Exit = Omit<LeavingLine, "isReplaced" | "seed"> & { shownFrom: number };

const middle = ({ y0, y1 }: Box) => (y0 + y1) / 2;

/**
 * Check whether the boxes share more than half of the shorter one's height.
 */
function sameHeight(a: Box, b: Box): boolean {
  const shared = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return shared > Math.min(a.y1 - a.y0, b.y1 - b.y0) / 2;
}

/**
 * Extend a line's box to its outline, up to halfway to the lines that leave at the same time.
 */
function readingBox(exit: Exit, exits: Exit[]): Box {
  const { box } = exit;
  const others = exits.filter(
    (other) => other.start < exit.end && exit.start < other.end && !sameHeight(other.box, box),
  );
  const above = others.filter((other) => middle(other.box) < middle(box));
  const below = others.filter((other) => middle(other.box) > middle(box));
  return {
    x0: box.x0 - MARGIN,
    y0: Math.max(box.y0 - MARGIN, ...above.map((other) => (other.box.y1 + box.y0) / 2)),
    x1: box.x1 + MARGIN,
    y1: Math.min(box.y1 + MARGIN, ...below.map((other) => (other.box.y0 + box.y1) / 2)),
  };
}

/**
 * List the lines that draw something, with the time that each one takes to evaporate.
 */
export function leavingLines(scene: Scene, layout: Layout, duration: number): LeavingLine[] {
  const exits = scene.lines.flatMap((line): Exit[] => {
    const syllables = line.rows
      .flatMap((row) => row.syllables)
      .filter((syllable) => layout.boxes[syllable]);
    if (syllables.length === 0) {
      return [];
    }
    const start = line.shownUntil - line.fadeOut;
    const box = boxUnion(syllables.map((syllable) => layout.boxes[syllable]!));
    return [{ syllables, box, shownFrom: line.shownFrom, start, end: start + duration }];
  });
  const laterAtSameHeight = (exit: Exit) =>
    exits.filter((other) => other.start > exit.start && sameHeight(other.box, exit.box));
  const shortened = exits.map((exit) => ({
    ...exit,
    end: Math.min(exit.end, ...laterAtSameHeight(exit).map((other) => other.start)),
  }));
  return shortened.map((exit, i) => {
    const { syllables, box, start, end } = exit;
    const isReplaced = exits.some(
      (other) => other.start > start && other.shownFrom < end && boxesOverlap(other.box, box),
    );
    return {
      syllables,
      box: readingBox(exit, shortened),
      start,
      end,
      isReplaced,
      seed: 50 * noise(i),
    };
  });
}

function rgb(hex: string): number[] {
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
}

export default defineEffect({
  id: "lyric-smoke",
  version: "1.0.0",
  name: "Lyric Smoke",
  description: "Each line turns into smoke and drifts away, instead of fading out.",
  options: {
    duration: number({
      label: "Duration (seconds)",
      min: 0.3,
      max: MAX_DURATION,
      step: 0.1,
      default: 1.4,
    }),
    order: choice({
      label: "Order",
      choices: { sweep: "Left to right", together: "All at once" },
      default: "sweep",
    }),
    rise: number({
      label: "Rise",
      help: "How far the smoke rises.",
      min: 0,
      max: 100,
      step: 5,
      default: 45,
    }),
    swirl: number({
      label: "Swirl",
      help: "How far the smoke is carried sideways and curled.",
      min: 0,
      max: 30,
      step: 1,
      default: 12,
    }),
    tint: number({
      label: "Tint",
      help: "How much the smoke takes the color below. At 0, it keeps the colors of the lyrics.",
      min: 0,
      max: 1,
      step: 0.1,
      default: 0.3,
    }),
    fill: color({ label: "Smoke Color", default: "#e8ecf2" }),
  },
  exitTime: MAX_DURATION,
  usesSprites: true,
  shaders: { text: smokeShader },
  prepare: ({ scene, layout, options }) => ({
    lines: leavingLines(scene, layout, options.duration).sort((a, b) => a.start - b.start),
    sweeps: options.order === "sweep",
    uniforms: {
      duration: options.duration,
      rise: options.rise,
      swirl: options.swirl,
      tint: options.tint,
      color: rgb(options.fill),
    },
  }),
  frame: (t, { lines, sweeps, uniforms }) => {
    const recent = lines.filter(
      ({ start }) => start - ROUNDING <= t && t < start + MAX_DURATION + ROUNDING,
    );
    const drawn = recent.filter(({ end }) => t < end).slice(-MAX_LINES);
    const places = drawn.map(({ box, start, end, isReplaced, seed }, i): [string, number[]][] => {
      const progress = Math.max(0, (t - start) / (end - start));
      const sweep = sweeps ? (isReplaced ? SHORT_SWEEP : SWEEP) : 0;
      return [
        [`box${i}`, [box.x0, box.y0, box.x1, box.y1]],
        [`life${i}`, [progress, seed, sweep]],
      ];
    });
    return {
      uniforms: { ...uniforms, count: drawn.length, ...Object.fromEntries(places.flat()) },
      // A line at the same height may be leaving now, and its box would also show these lines.
      sprites: recent
        .filter((line) => !drawn.includes(line))
        .flatMap(({ syllables }) =>
          syllables.map((syllable): Sprite => ({ syllable, opacity: 0 })),
        ),
    };
  },
});
