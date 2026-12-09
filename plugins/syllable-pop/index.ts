import {
  choice,
  color,
  defineEffect,
  Layout,
  number,
  rowKey,
  Scene,
  Sprite,
  sungRuns,
  SungUnit,
  toggle,
} from "@/lib/effects";

// In seconds. The rise doesn't depend on the syllable's length, so that every pop feels alike.
const TIMING = {
  rise: 0.08,
  // A very short syllable still takes this long to settle back, after it has ended.
  minFall: 0.15,
};

// A syllable or a word, which pops as one.
export interface Pop {
  syllables: number[];
  start: number;
  // The time it takes to settle back from the peak.
  fall: number;
  // Horizontally, this is the middle of the syllable or word.
  // Vertically, it is the middle of its row.
  pivot: { x: number; y: number };
}

/**
 * List the syllables or the words that are sung, in the scene's order.
 */
export function pops(scene: Scene, layout: Layout, unit: SungUnit): Pop[] {
  const runs = sungRuns(scene, layout, unit);
  const rows = new Map<string, { top: number; bottom: number }>();
  for (const index of runs.flat()) {
    const box = layout.boxes[index]!;
    const key = rowKey(scene.syllables[index]);
    const row = rows.get(key) ?? { top: Infinity, bottom: -Infinity };
    rows.set(key, { top: Math.min(row.top, box.y0), bottom: Math.max(row.bottom, box.y1) });
  }
  return runs.map((syllables) => {
    const boxes = syllables.map((i) => layout.boxes[i]!);
    const first = scene.syllables[syllables[0]];
    const { end } = scene.syllables[syllables[syllables.length - 1]];
    const { top, bottom } = rows.get(rowKey(first))!;
    const left = Math.min(...boxes.map(({ x0 }) => x0));
    const right = Math.max(...boxes.map(({ x1 }) => x1));
    return {
      syllables,
      start: first.start,
      fall: Math.max(TIMING.minFall, end - first.start - TIMING.rise),
      pivot: { x: (left + right) / 2, y: (top + bottom) / 2 },
    };
  });
}

/**
 * Get the strength of a pop from 0 to 1, `age` seconds after its start.
 */
export function popStrength(age: number, fall: number): number {
  if (age <= 0 || age >= TIMING.rise + fall) {
    return 0;
  }
  if (age < TIMING.rise) {
    const left = 1 - age / TIMING.rise;
    return 1 - left * left;
  }
  const left = 1 - (age - TIMING.rise) / fall;
  return left * left * (3 - 2 * left);
}

export default defineEffect({
  id: "syllable-pop",
  version: "1.0.0",
  name: "Syllable Pop",
  description:
    "Each syllable grows, jumps and flashes when it starts, then settles back while it is sung.",
  options: {
    unit: choice({
      label: "What Pops",
      choices: { syllable: "Each syllable", word: "Each word" },
      default: "syllable",
    }),
    size: number({
      label: "Size",
      help: "How large the syllable or word gets. 1 keeps its normal size.",
      min: 1,
      max: 1.6,
      step: 0.05,
      default: 1.2,
    }),
    height: number({
      label: "Jump Height",
      help: "How high the syllable or word jumps. 0 keeps it in place.",
      min: 0,
      max: 12,
      step: 0.5,
      default: 3,
    }),
    flashes: toggle({ label: "Flash", default: true }),
    flash: color({ label: "Flash Color", default: "#ffe14d" }),
  },
  usesSprites: true,
  prepare: ({ scene, layout, options }) => ({
    ...options,
    pops: pops(scene, layout, options.unit),
  }),
  frame: (t, { pops, size, height, flashes, flash }) => ({
    sprites: pops.flatMap(({ syllables, start, fall, pivot }, index): Sprite[] => {
      const strength = popStrength(t - start, fall);
      if (strength === 0) {
        return [];
      }
      return syllables.map((syllable) => ({
        syllable,
        pivot,
        scale: 1 + (size - 1) * strength,
        dy: -height * strength,
        ...(flashes && { fill: { color: flash, amount: strength } }),
        order: index + 1,
      }));
    }),
  }),
});
