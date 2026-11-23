import {
  choice,
  defineEffect,
  featureAt,
  featureSpan,
  FeatureSpan,
  featureValues,
  Layout,
  number,
  positionInSpan,
  rowKey,
  Scene,
  Sprite,
  sungRuns,
  SungUnit,
} from "@/lib/effects";

// In seconds. A word starts to swell early, so that it is already large when its sound starts.
const TIMING = {
  lead: 0.06,
  rise: 0.12,
  fall: 0.25,
};

// The quietest words get this share of the full swell.
const QUIET_SWELL = 0.25;

// Words swell to this level while the track's loudness isn't available.
const DEFAULT_LEVEL = 0.5;

// The full scale, used when the singing has no span.
const FULL_SPAN: FeatureSpan = { quiet: 0, loud: 1 };

// The smallest distance between a row and the sides of the canvas, in script units.
const MARGIN = 4;

// A word or syllable that swells, or a count-in mark that only moves to make room.
export interface RowPart {
  syllables: number[];
  x0: number;
  x1: number;
  start: number;
  end: number;
  sung: boolean;
}

export interface SwellingRow {
  // The vertical middle of the row's ink, which stays in place.
  y: number;
  // How much wider the row can get before it leaves the canvas.
  room: number;
  from: number;
  until: number;
  // From left to right.
  parts: RowPart[];
}

/**
 * List the rows of the lyrics, with the parts of each one.
 */
export function swellingRows(scene: Scene, layout: Layout, unit: SungUnit): SwellingRow[] {
  const marks = scene.syllables.flatMap(({ kind }, i) =>
    kind === "countIn" && layout.boxes[i] ? [[i]] : [],
  );
  const rows = new Map<string, RowPart[]>();
  for (const syllables of [...sungRuns(scene, layout, unit), ...marks]) {
    const boxes = syllables.map((i) => layout.boxes[i]!);
    const first = scene.syllables[syllables[0]];
    const key = rowKey(first);
    rows.set(key, rows.get(key) ?? []);
    rows.get(key)!.push({
      syllables,
      x0: Math.min(...boxes.map((box) => box.x0)),
      x1: Math.max(...boxes.map((box) => box.x1)),
      start: first.start,
      end: scene.syllables[syllables[syllables.length - 1]].end,
      sung: first.kind === "sung",
    });
  }
  return [...rows.values()].map((parts) => {
    parts.sort((a, b) => a.x0 - b.x0);
    const boxes = parts.flatMap(({ syllables }) => syllables.map((i) => layout.boxes[i]!));
    const sung = parts.filter((part) => part.sung);
    const left = Math.min(...parts.map(({ x0 }) => x0));
    const right = Math.max(...parts.map(({ x1 }) => x1));
    const side = Math.min(left, scene.canvas.width - right) - MARGIN;
    return {
      y: (Math.min(...boxes.map(({ y0 }) => y0)) + Math.max(...boxes.map(({ y1 }) => y1))) / 2,
      room: Math.max(0, 2 * side),
      from: Math.min(...sung.map(({ start }) => start)) - TIMING.lead,
      until: Math.max(...sung.map(({ end }) => end)) + TIMING.fall,
      parts,
    };
  });
}

function smooth(x: number): number {
  const within = Math.min(1, Math.max(0, x));
  return within * within * (3 - 2 * within);
}

/**
 * Get how far the part has swollen at time t, from 0 (normal size) to 1 (full swell).
 */
export function swellAmount({ start, end, sung }: RowPart, t: number): number {
  if (!sung) {
    return 0;
  }
  const rising = smooth((t - (start - TIMING.lead)) / TIMING.rise);
  return Math.min(rising, smooth((end + TIMING.fall - t) / TIMING.fall));
}

/**
 * Scale each part of the row by its growth, and spread the parts apart to fit.
 * The row stays centered, and spreads only as far as the canvas has room.
 */
export function rowSprites({ parts, y, room }: SwellingRow, growths: number[]): Sprite[] {
  const added = parts.map(({ x0, x1 }, i) => (x1 - x0) * growths[i]);
  const total = added.reduce((sum, width) => sum + width, 0);
  if (total === 0) {
    return [];
  }
  const spread = Math.min(1, room / total);
  let before = -total / 2;
  return parts.flatMap(({ syllables, x0, x1 }, i) => {
    const dx = spread * (before + added[i] / 2);
    before += added[i];
    const pivot = { x: (x0 + x1) / 2, y };
    return syllables.map((syllable) => ({ syllable, pivot, scale: 1 + growths[i], dx }));
  });
}

export default defineEffect({
  id: "vocal-swell",
  version: "1.0.0",
  name: "Vocal Swell",
  description: "Words grow with the loudness of the vocals while they are sung.",
  options: {
    unit: choice({
      label: "What Swells",
      choices: { word: "Each word", syllable: "Each syllable" },
      default: "word",
    }),
    size: number({
      label: "Size",
      help: "How large a word gets at the loudest singing. 1.3 is 30% larger than normal.",
      min: 1.05,
      max: 1.6,
      step: 0.05,
      default: 1.3,
    }),
  },
  features: {
    level: { kind: "loudness", from: ["vocals", "song"] },
  },
  usesSprites: true,
  prepare: ({ scene, layout, options, features: { level } }) => {
    const rows = swellingRows(scene, layout, options.unit);
    const sung = rows.flatMap(({ parts }) => parts.filter((part) => part.sung));
    const loudness = level && sung.flatMap(({ start, end }) => featureValues(level, start, end));
    return {
      rows,
      level,
      span: (loudness && featureSpan(loudness)) ?? FULL_SPAN,
      size: options.size,
    };
  },
  frame: (t, { rows, level, span, size }) => ({
    sprites: rows
      .filter(({ from, until }) => from < t && t < until)
      .flatMap((row) =>
        rowSprites(
          row,
          row.parts.map((part) => {
            const amount = swellAmount(part, t);
            if (amount === 0) {
              return 0;
            }
            // A word shrinks from the size it had when it ended.
            const loudness = level
              ? positionInSpan(featureAt(level, Math.min(t, part.end)), span)
              : DEFAULT_LEVEL;
            return (size - 1) * amount * (QUIET_SWELL + (1 - QUIET_SWELL) * loudness);
          }),
        ),
      ),
  }),
});
